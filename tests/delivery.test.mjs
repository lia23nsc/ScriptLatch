import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ZipReader,BlobReader,Uint8ArrayWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {delivery,validate} from '../web/pack.mjs'

const input={
  filename:'安装.exe',output:new Blob(['packaged output']),
  files:[
    {path:'start.py',protect:true,file:new Blob(['private-canary'])},
    {path:'原厂/Setup.bin',file:new Blob(['original data'])},
    {path:'empty',file:new Blob([])}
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
  assert.throws(()=>validate([...files,{path:'START.py'}],'start.py'),/重名/)
  for (const path of ['../a','d/a.','con.txt','a?b','C:/abc']) {
    assert.throws(()=>validate([...files,{path}],'start.py'),/路径/)
  }
  assert.throws(()=>validate([{path:'start.py',file:{size:17*1024**2},protect:true}],'start.py'),/16 MB/)
  validate([...files,{path:'media',file:{size:15*1024**3}}],'start.py')
})
