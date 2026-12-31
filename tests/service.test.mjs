import {test,before,after} from 'node:test'
import assert from 'node:assert/strict'
import {compactVerify,decodeProtectedHeader,importJWK} from 'jose'
import {join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import {start,connect,run,workspace} from './support.mjs'
import {pack} from '../web/pack.mjs'
import {b64,un64} from '../server/crypto.mjs'
import {activationOrigin} from '../server/activation.mjs'
import {newSecrets} from '../server/keys.mjs'

let service,a,b,install,other,offline
const uuid=()=>crypto.randomUUID()
const product=async (name,mode='once')=>{
  const p=await service.admin('product',{name,mode})
  return service.admin('build',{product:p.id})
}
const code=async pkg=>(await service.admin('issue',{product:pkg?.product.id,mode:'once',count:1})).codes[0]

before(async ()=>{
  service=process.env.SL_TEST_ORIGIN ? connect(process.env.SL_TEST_ORIGIN,process.env.SL_TEST_ADMIN) : await start()
  ;[a,b]=await Promise.all([service.device(),service.device()])
  const tag=uuid().slice(0,6)
  install=await product(tag+' 原机安装')
  other=await product(tag+' 其他产品')
  offline=await product(tag+' 永久工具','offline')
})
after(async ()=>service?.stop?.())

test('Admin-only gateway preview leaves the real product and license lists unchanged',async()=>{
  const before=await service.admin('state')
  assert.equal((await service.send('admin/build',{preview:true})).status,401)
  const preview=await service.admin('build',{preview:true})
  assert.equal(preview.preview,true)
  assert.ok(preview.build && preview.publicKey && preview.key)
  assert.deepEqual(await service.admin('state'),before)
})

test('gateway must be a bare HTTPS origin',()=>{
  assert.equal(activationOrigin(undefined),undefined)
  assert.equal(activationOrigin('https://gateway.example/'),'https://gateway.example')
  for(const value of ['',null,'http://gateway.example','https://a@b.example','https://b.example/api',
    'https://b.example?x','https://b.example#x','//gateway.example','https://b.example/../']) {
    assert.throws(()=>activationOrigin(value),/ACTIVATION_ORIGIN/)
  }
})
if(!process.env.SL_TEST_ORIGIN) test('only server configuration selects the activation origin in new packages',async t=>{
  const data=workspace('gateway')
  const gateway='https://gateway.example'
  writeFileSync(join(data,'secrets.json'),JSON.stringify({...await newSecrets(),ACTIVATION_ORIGIN:gateway+'/'}))
  const remote=await start({data})
  t.after(()=>remote.stop())
  for (const [backend,expected] of [[remote,gateway],[service,service.origin]]) {
    for(const mode of ['once','offline']) {
      const product=await backend.admin('product',{name:uuid(),mode})
      const launcher=readFileSync('dist/public/launcher.bin')
      const entry='test.cmd'
      const output=await pack({server:backend.origin,launcher,entry,files:[
        {path:entry,action:'encrypt',file:new Blob(['exit /b 0'])},
        {path:'media/x.dat',action:'external',file:{size:25}},
        {path:'private/.env',action:'exclude',get file(){throw Error('excluded file opened')}}],
        register:()=>backend.admin('build',{product:product.id,activationOrigin:'https://ignored.example'})})
      const {sl}=decodeProtectedHeader(await output.slice(launcher.length,-44).text())
      assert.equal(sl.server,expected)
      assert.deepEqual(sl.assets,[{path:'media/x.dat',size:25}])
      assert.ok(!JSON.stringify(sl).includes('private/.env'))
      assert.equal(sl.mode,mode)
    }
  }
})

if (!process.env.SL_TEST_ORIGIN) test('local management handoff is single-use',async ()=>{
  const open=()=>service.send('open',{ticket:service.url.hash.slice(6)},{origin:service.origin})
  assert.equal((await open()).status,200)
  assert.equal((await open()).status,401)
})
else test('Windows launcher works against local Workers + D1 and consumes one activation',async ()=>{
  const server=process.env.SL_TEST_ORIGIN
  assert.equal(new URL(server).hostname,'127.0.0.1')
  const launcher=readFileSync('dist/public/launcher.bin')
  const root=workspace('worker')
  const entry='example.cmd'
  const file=new Blob(['@echo off\r\necho OK>>"%SCRIPTLATCH_ROOT%\\out.txt"\r\nexit /b 0\r\n'])
  const blob=await pack({files:[{path:entry,file,action:'encrypt'}],entry,server,launcher,register:()=>install})
  const exe=join(root,'worker.exe')
  writeFileSync(exe,new Uint8Array(await blob.arrayBuffer()))
  const key=await code(install)
  const first=await run(exe,key)
  assert.equal(first.exit,0,first.output)
  assert.match(first.output,/Stage: done/)
  assert.equal((await run(exe,key)).exit,1)
  assert.equal(readFileSync(join(root,'out.txt'),'utf8').trim(),'OK')
})
test('requires admin token, same-origin browser posts, input limits and device proof',async ()=>{
  assert.equal((await service.send('admin/state')).status,401)
  assert.equal((await service.send('admin/state',{}, {Origin:'https://invalid.example'})).status,403)
  await service.admin('issue',{count:31,mode:'once'},400)
  await service.admin('product',{name:install.product.name,mode:'once'},409)
  await service.admin('state',{filter:'x'.repeat(17000)},413)
  const proof=await a.proof('claim',{attempt:uuid(),time:1})
  assert.equal((await service.send('client/claim',proof)).status,403)
  assert.equal((await service.send('client/claim',{})).status,403)
})
test('only one of two machines wins, same attempt can recover response and confirm exactly once',async ()=>{
  const claim={build:install.build,code:await code(install),attempt:uuid()}
  const both=await Promise.all([a,b].map(d=>d.call('claim',claim,null)))
  assert.deepEqual(both.map(r=>r.status).sort(),[200,409])
  const [win,lose]=both[0].status===200?[a,b]:[b,a]
  await win.call('claim',claim)
  const finish={attempt:claim.attempt,build:claim.build,exit:0}
  await lose.call('finish',finish,409)
  await win.call('finish',finish)
  await win.call('finish',finish)
  await win.call('finish',{...finish,exit:1},409)
  await win.call('claim',claim,409)
  await win.call('claim',{...claim,attempt:uuid()},409)
})
test('universal code binds to one product, retries stay bound to the original device',async ()=>{
  const claim={build:install.build,attempt:uuid(),code:await code()}
  await a.call('claim',{...claim,build:offline.build},403)
  await a.call('claim',claim)
  await a.call('finish',{...claim,exit:27})
  const retry={...claim,previous:claim.attempt,attempt:uuid()}
  await a.call('claim',{...retry,build:other.build},403)
  await b.call('claim',retry,409)
  await a.call('claim',claim,409)
  await a.call('claim',retry)
  await a.call('finish',{...claim,exit:0},409)
  await a.call('finish',{...retry,exit:0})
})
test('one pending approval, only one replacement is issued, original code stays spent',async ()=>{
  const once={build:install.build,code:await code(install),attempt:uuid()}
  await a.call('claim',{...once,build:other.build},403)
  await a.call('reinstall',once,409)
  await a.call('claim',once)
  await a.call('finish',{...once,exit:0})
  const submission={...once,request:uuid()}
  const first=await a.call('reinstall',submission)
  assert.equal(first.id,submission.request)
  assert.equal((await a.call('reinstall',once)).id,first.id)
  await service.admin('decide',{id:first.id,approve:false})
  await a.call('reinstall',submission,409)
  assert.ok(!(await service.admin('state')).pending.some(row=>row.id===first.id))
  const {id}=await b.call('reinstall',{...once,reason:'更换系统'})
  const current=await service.admin('state')
  assert.ok(current.pending.find(p=>p.id===id)?.original)
  const decide=()=>service.admin('decide',{id,approve:true})
  const results=await Promise.allSettled([decide(),decide()])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  const winner=results.find(r=>r.status==='fulfilled').value
  assert.notEqual(winner.code,once.code)
  await service.admin('decide',{id,approve:true},409)
  await a.call('claim',once,409)
  await b.call('claim',{...once,code:winner.code,attempt:uuid()})
})
test('offline license signature, device wrapping and product scope interoperate',async ()=>{
  const claim={build:offline.build,attempt:uuid(),code:(await code(offline)).toLowerCase()}
  const {token}=await a.call('claim',claim)
  const pub=await importJWK({...offline.publicKey,kty:'EC',crv:'P-256'},'ES256')
  const verified=await compactVerify(token,pub,{algorithms:['ES256']})
  const body=JSON.parse(new TextDecoder().decode(verified.payload))
  assert.equal(body.product,offline.product.id)
  assert.equal(body.mode,'offline')
  assert.equal(body.attempt,claim.attempt)
  const key=await crypto.subtle.decrypt('RSA-OAEP',a.wrapKey.privateKey,un64(body.wrapped))
  assert.equal(b64(new Uint8Array(key)),offline.key)
  await b.call('claim',claim,409)
  await a.call('finish',{...claim,exit:0},409)
  await a.call('claim',{...claim,attempt:uuid()},409)
})
test('admin can retrieve unused codes and filter notes without sending full codes in lists',async ()=>{
  const note='备注 _% '+uuid().slice(0,6)
  const {codes}=await service.admin('issue',{count:3,note,mode:'offline'})
  const state=await service.admin('state',{filter:note})
  assert.equal(state.licenses.length,3)
  for (const {id} of state.licenses) {
    const {code}=await service.admin('code',{id})
    assert.ok(codes.includes(code))
    assert.ok(!JSON.stringify(state).includes(code))
  }
})
