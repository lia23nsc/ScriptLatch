import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {join} from 'node:path'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {decodeProtectedHeader} from 'jose'
import {start,connect,workspace,run} from './support.mjs'
import edge from '../gateway/activation.js'
import {activationRoutes,pack} from '../web/pack.mjs'
import {verifiedDirect} from '../server/activation.mjs'

const worker='https://routing.fixture.workers.dev', gateway='https://routing-fixture.netlify.app'
const launcher=readFileSync('dist/public/launcher.bin')
const probe=join(workspace('route-probe'),'probe.exe')
execFileSync(join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  ['/nologo','/utf8output','/platform:x64','/out:'+probe,join('tests','RouteProbe.cs')],{windowsHide:true,encoding:'utf8'})

test('Only a verified route for this Worker may add a second address',()=>{
  assert.equal(verifiedDirect(gateway,worker+'|'+gateway),worker)
  for(const value of [undefined,worker,worker+'|'+gateway+'/',worker+'|'+gateway+'|x',
    'https://evil.example|'+gateway,worker+'.example|'+gateway])
    assert.equal(verifiedDirect(gateway,value),undefined)
  for(const site of [gateway+'/path',gateway+'?x',gateway+'.example','http://routing-fixture.netlify.app',
    'https://a@routing-fixture.netlify.app','https://preview--routing-fixture.netlify.app'])
    assert.throws(()=>activationRoutes(worker,{activationOrigin:site,directOrigin:worker}),/不匹配/)
  assert.throws(()=>activationRoutes(worker,{activationOrigin:gateway,directOrigin:'https://other.fixture.workers.dev'}))
  assert.equal(activationRoutes(worker,{}).server,worker)
  assert.equal(activationRoutes(worker,{activationOrigin:gateway}).direct,undefined)
})

// Two local HTTP listeners share one real issuer. The second uses the unmodified
// Edge handler. The fixture redirects only its reserved .invalid upstream.
async function fixture(t,{dual=true,mode='once'}={}) {
  const origin=process.env.SL_TEST_ORIGIN
  if(origin) assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  const backend=origin?{origin,...connect(origin,process.env.SL_TEST_ADMIN)}:await start()
  if(!origin) t.after(()=>backend.stop())
  const original=globalThis.fetch
  globalThis.fetch=(url,options)=>{
    const u=new URL(url)
    if(u.origin==='https://issuer.invalid'){
      assert.equal(options.redirect,'error')
      assert.ok(!new Headers(options.headers).has('authorization'))
      return original(backend.origin+u.pathname,options)
    }
    assert.equal(u.origin,backend.origin)
    return original(url,options)
  }
  t.after(()=>{globalThis.fetch=original})
  const root=workspace('dual'),file=join(root,'run.exe'),marker=join(root,'installed.txt')
  const product=await backend.admin('product',{name:'routing-'+crypto.randomUUID(),mode})
  const registration=await backend.admin('build',{product:product.id})
  const {codes:[code]}=await backend.admin('issue',{product:product.id,count:1})
  const script='@echo off\r\necho run>>"%SCRIPTLATCH_ROOT%\\installed.txt"\r\nexit /b 0\r\n'
  const blob=await pack({files:[{path:'start.cmd',action:'encrypt',file:new Blob([script])}],
    server:worker,entry:'start.cmd',launcher,register:()=>({...registration,activationOrigin:gateway,
      ...(dual?{directOrigin:worker}:{})})})
  const {sl}=decodeProtectedHeader(await blob.slice(launcher.length,-44).text())
  assert.equal(sl.server,gateway)
  assert.equal(sl.direct,dual?worker:undefined)
  assert.equal(Object.hasOwn(sl,'direct'),dual)
  writeFileSync(file,new Uint8Array(await blob.arrayBuffer()))
  const faults={},calls=[],errors=[]
  async function listen(route) {
    const server=createServer(async(req,res)=>{
      try {
        const op=req.url.split('/').at(-1)
        assert.equal(req.method,'POST')
        assert.match(req.url,/^\/api\/client\/(claim|finish|reinstall)$/)
        assert.equal(req.headers.authorization,undefined)
        assert.equal(req.headers.cookie,undefined)
        const chunks=[]
        for await(const part of req) chunks.push(part)
        const body=Buffer.concat(chunks)
        const data=JSON.parse(Buffer.from(JSON.parse(body).payload,'base64url'))
        const name=route+'.'+op
        calls.push({name,data,body})
        const fault=faults[name]
        if(fault==='timeout') return
        if(typeof fault==='number') {
          res.writeHead(fault,{'content-type':'application/json',location:gateway+req.url})
          return res.end('{"error":"test denial"}')
        }
        if(fault==='json') return res.end('broken')
        const options={method:'POST',headers:{'content-type':'application/json'},body}
        const response=route==='direct'?await original(backend.origin+req.url,options):
          await edge(new Request(gateway+req.url,options),{})
        const text=await response.text()
        if(fault==='drop') return res.destroy()
        if(fault==='bad-permit') return res.end('{"token":"not-a-permit"}')
        res.writeHead(response.status,{'content-type':'application/json'})
        res.end(text)
      } catch(err) {errors.push(err);res.destroy()}
    })
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{server.closeAllConnections();server.close()})
    return String(server.address().port)
  }
  const args=[file,await listen('direct'),await listen('gateway')]
  async function launch(value=code,choice='RUN',exit=0) {
    const result=await run(probe,value,choice,'routing',args)
    if(errors.length) throw errors[0]
    assert.equal(result.exit,exit,result.output)
    return result.output
  }
  return {calls,faults,launch,backend,product,steps:()=>calls.map(c=>c.name),
    count:()=>existsSync(marker)?readFileSync(marker,'utf8').trim().split(/\r?\n/).length:0}
}

test('Real EXE uses only the Worker when healthy, including reinstall. Legacy gateway-only stays single',async t=>{
  for(const dual of [true,false]) await t.test(dual?'direct':'legacy',async t=>{
    const {steps,launch,count}=await fixture(t,{dual})
    const route=dual?'direct':'gateway'
    await launch()
    await launch(undefined,'RUN',1)
    await launch('','REQUEST')
    assert.deepEqual(steps(),['claim','finish','reinstall'].map(op=>route+'.'+op))
    assert.equal(count(),1)
  })
})

test('A timed-out claim switches once and finish stays on the working gateway',async t=>{
  const {calls,steps,faults,launch,count}=await fixture(t)
  faults['direct.claim']='timeout'
  const start=Date.now()
  await launch()
  assert.ok(Date.now()-start<14000)
  assert.deepEqual(steps(),['direct.claim','gateway.claim','gateway.finish'])
  assert.ok(calls[0].body.equals(calls[1].body))
  assert.equal(calls[0].data.attempt,calls[2].data.attempt)
  assert.equal(count(),1)
})

test('Lost responses after commit preserve both the install attempt and the reinstall request',async t=>{
  const {calls,steps,faults,launch,count,backend,product}=await fixture(t)
  faults['direct.claim']='drop'
  faults['gateway.finish']='drop'
  faults['direct.reinstall']='drop'
  await launch()
  await launch('','REQUEST')
  assert.deepEqual(steps(),['direct.claim','gateway.claim','gateway.finish','direct.finish','direct.reinstall','gateway.reinstall'])
  for(const i of [0,2,4]) assert.ok(calls[i].body.equals(calls[i+1].body))
  assert.equal(new Set(calls.map(c=>c.data.pub)).size,1)
  assert.equal(new Set(calls.map(c=>c.data.build)).size,1)
  assert.equal(calls[0].data.attempt,calls[2].data.attempt)
  const state=await backend.admin('state')
  const license=state.licenses.find(l=>l.product===product.id)
  assert.equal(license.state,'done')
  const pending=state.pending.filter(r=>r.license===license.id)
  assert.equal(pending.length,1)
  assert.equal(pending[0].id,calls[4].data.request)
  assert.equal(count(),1)
})

test('Both routes fail. Restart preserves the attempt, pending restart only reports',async t=>{
  const {calls,steps,faults,launch,count}=await fixture(t)
  faults['direct.claim']=522
  faults['gateway.claim']=502
  assert.match(await launch(undefined,'RUN',1),/Stage: claiming/)
  assert.equal(count(),0)
  assert.deepEqual(steps(),['direct.claim','gateway.claim'])
  delete faults['direct.claim']
  faults['direct.finish']='drop'
  faults['gateway.finish']=503
  assert.match(await launch('','RUN',1),/Stage: pending/)
  assert.equal(calls[0].data.attempt,calls[2].data.attempt)
  assert.equal(count(),1)
  delete faults['direct.finish']
  await launch('')
  assert.deepEqual(steps().slice(2),['direct.claim','direct.finish','gateway.finish','direct.finish'])
  assert.equal(count(),1)
})

test('No alternate route after rejection, throttling, TLS status, invalid JSON, or unverified permit',async t=>{
  const {steps,faults,launch,count}=await fixture(t)
  for(const failure of [302,401,403,404,409,429,500,525,526,'json','bad-permit']) {
    const n=steps().length
    faults['direct.claim']=failure
    await launch(undefined,'RUN',1)
    assert.deepEqual(steps().slice(n),['direct.claim'])
    assert.equal(count(),0)
  }
})

test('Offline license activated via backup is usable after restart without either route',async t=>{
  const {faults,steps,launch,count}=await fixture(t,{mode:'offline'})
  faults['direct.claim']=504
  await launch()
  faults['gateway.claim']=503
  await launch('')
  assert.deepEqual(steps(),['direct.claim','gateway.claim'])
  assert.equal(count(),2)
})
