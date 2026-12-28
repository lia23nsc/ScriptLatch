import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import edge from '../gateway/activation.js'
import {start} from './support.mjs'
import worker from '../server/worker.mjs'
import {probeGateway} from '../tools/netlify-gateway.mjs'

const testHost='https://gateway.example'
const route='/api/client/claim'
const origin='https://issuer.invalid'
const page=readFileSync(new URL('../gateway/index.html',import.meta.url),'utf8')
const context={next:async()=>new Response(page)}
test('isolated edge using original licence service and device proofs',async t=>{
  const issuer=await start()
  t.after(()=>issuer.stop())
  const {id:product}=await issuer.admin('product',{name:'Public gateway dry run',mode:'once'})
  const {build}=await issuer.admin('build',{product})
  const code=(await issuer.admin('issue',{product,count:1})).codes[0]
  const first=await issuer.device(),second=await issuer.device()
  const attempt=crypto.randomUUID()
  const issued=await first.proof('claim',{code,attempt,build,previous:''})
  const other=await second.proof('claim',{code,attempt:crypto.randomUUID(),build,previous:''})
  const receipt=await first.proof('finish',{build,attempt,exit:0})
  const request=await first.proof('reinstall',{build,code,reason:'validation'})
  const original=globalThis.fetch
  const forwarded=[]
  t.after(()=>{globalThis.fetch=original})
  globalThis.fetch=async(url,options)=>{
    assert.equal(new URL(url).origin,origin)
    assert.equal(options.redirect,'error')
    assert.ok(!new Headers(options.headers).has('authorization'))
    assert.ok(!new Headers(options.headers).has('cookie'))
    forwarded.push(new URL(url).pathname)
    if (!options.method || options.method === 'GET') return worker.fetch(new Request(url),{})
    return original(issuer.origin+new URL(url).pathname,options)
  }
  const send=(path,body,headers={})=>edge(new Request(testHost+path,{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...headers}}),context)
  assert.equal((await send('/api/admin/state',{})).status,404)
  assert.equal((await send(route,{}, {authorization:'Bearer example'})).status,403)
  assert.equal((await send(route,{}, {origin:'https://elsewhere.example'})).status,403)
  assert.equal((await send(route+'?url=elsewhere',{})).status,404)
  assert.equal((await send(route,{}, {'content-type':'text/plain'})).status,415)
  assert.equal((await send(route,{v:'a'.repeat(16500)})).status,413)
  assert.equal(forwarded.length,0)
  const duration=await probeGateway({origin:'https://scriptlatch-check.netlify.app',
    request:(url,options)=>edge(new Request(url,options),context)})
  assert.ok(duration>=0)
  assert.deepEqual(forwarded,[route,route,'/api/client/finish','/api/client/reinstall'])
  assert.match(await (await edge(new Request(testHost),context)).text(),/data-worker="ready"/)
  const dry=await send(route,{}, {origin:testHost})
  assert.equal(dry.status,403)
  assert.equal((await dry.json()).error,'设备验证失败，请检查系统时间')
  const claim=await send(route,issued,{cookie:'example=one'})
  assert.equal(claim.status,200)
  assert.equal(claim.headers.get('cache-control'),'no-store')
  assert.ok((await claim.json()).token)
  assert.equal((await send(route,other)).status,409)
  for(const n of [1,2]){
    const result=await send('/api/client/finish',receipt)
    assert.equal(result.status,200)
    assert.equal((await result.json()).state,'done')
  }
  assert.equal((await send(route,issued)).status,409)
  assert.equal((await send('/api/client/reinstall',request)).status,200)
  globalThis.fetch=original
  const current=await issuer.admin('state')
  assert.equal(current.pending.length,1)
  assert.equal(current.licenses[0].state,'done')
})
