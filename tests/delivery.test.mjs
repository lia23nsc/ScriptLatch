import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ZipReader,BlobReader,Uint8ArrayWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {defaultAction,delivery,planFiles,validate} from '../web/pack.mjs'

const input={
  filename:'安装.exe',output:new Blob(['packaged output']),
  files:[
    {path:'start.py',action:'encrypt',file:new Blob(['private-canary'])},
    {path:'原厂/Setup.bin',action:'external',file:new Blob(['original data'])},
    {path:'empty',action:'external',file:new Blob([])},
    {path:'私有/.env',action:'exclude',get file(){throw Error('must not read excluded files')}}
  ]
}

async function check(blob) {
  const reader=new ZipReader(new BlobReader(blob),{useWebWorkers:false})
  try {
    const entries=await reader.getEntries()
    assert.deepEqual(entries.map(e=>e.filename),['安装.exe','原厂/Setup.bin','empty'])
    const text=await Promise.all(entries.map(async entry=>new TextDecoder().decode(
      await entry.getData(new Uint8ArrayWriter(),{checkSignature:true}))))
    assert.deepEqual(text,['packaged output','original data',''])
  } finally {await reader.close()}
}

test('ZIP download and streaming write keep only the EXE and selected external resources',async ()=>{
  await check(await delivery(input))
  const chunks=[]
  let closed=false
  const writable=new WritableStream({write:part=>chunks.push(part.slice()),close(){closed=true}})
  await delivery({...input,writable})
  assert.ok(closed)
  await check(new Blob(chunks))
})

test('cancelling a save aborts the destination without finalizing a partial ZIP',async ()=>{
  const controller=new AbortController()
  let aborted=false,closed=false
  const writable=new WritableStream({write:()=>controller.abort(),abort:()=>{aborted=true},close:()=>{closed=true}})
  await assert.rejects(delivery({...input,signal:controller.signal,writable}),{name:'AbortError'})
  assert.equal(aborted,true)
  assert.equal(closed,false)
})

test('packaging rejects missing entries, oversized payloads and incompatible Windows paths',()=>{
  const files=input.files
  validate(files,'start.py')
  assert.throws(()=>validate(files,'empty'),/入口/)
  const external=path=>({path,action:'external',file:{size:0}})
  assert.throws(()=>validate([...files,external('START.py')],'start.py'),/重名/)
  for (const path of ['../a','d/a.','con.txt','a?b','C:/abc']) {
    assert.throws(()=>validate([...files,external(path)],'start.py'),/路径/)
  }
  assert.throws(()=>validate([{path:'start.py',file:{size:17*1024**2},action:'encrypt'}],'start.py'),/16 MiB/)
  validate([...files,{path:'media',action:'external',file:{size:15*1024**3}}],'start.py')
})

test('private paths take priority over script defaults without hiding ordinary resources',()=>{
  for(const path of ['.env','config/.ENV.local','.dev.vars.test','dir/SECRETS.JSON','.git/hooks/start.cmd',
    'ScriptLatch-授权码.txt','archive/ScriptLatch-授权码 (1).txt',
    'sub/.wrangler/config.py','.ssh/id_rsa','a/.netlify/state.json','x/__pycache__/data','key.PFX','a.pem',
    'a.sqlite3-wal','log.db-shm','foo.log','target.py.bak','nested/credentials.json','a.lic'])
    assert.equal(defaultAction(path),'exclude',path)
  for(const path of ['dir/setup.PY','test.Bat','start.cmd','config.psd1','x/hello.ps1'])
    assert.equal(defaultAction(path),'encrypt',path)
  for(const path of ['.environment','env/example.txt','dep/installer.msi','config.json','media/setup.exe'])
    assert.equal(defaultAction(path),'external',path)
})

test('only explicit external files are delivered, and re-included private files need review',async()=>{
  const files=['start.cmd','resource.txt','backup.key','.env.dev','other.ps1','ignore.log'].map(path=>
    ({path,action:defaultAction(path),file:{size:10}}))
  files[2].action='encrypt'
  files[3].action=files[4].action='external'
  const plan=validate(files,'start.cmd')
  assert.deepEqual(plan.review.map(f=>f.path),['backup.key','.env.dev','other.ps1'])
  assert.deepEqual(plan.exclude.map(f=>f.path),['ignore.log'])
  assert.equal(plan.protectedBytes,20)
  assert.equal(plan.externalBytes,30)
  files[0].action='exclude'
  assert.throws(()=>validate(files,'start.cmd'),/入口/)
  for(const action of [undefined,'unknown','',false]) {
    const bad=[{path:'bad',action,file:new Blob(['not for delivery'])}]
    assert.throws(()=>planFiles(bad),/排除/)
    await assert.rejects(delivery({...input,files:bad}),/排除/)
  }
})
