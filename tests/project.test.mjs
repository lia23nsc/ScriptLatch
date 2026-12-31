import test from 'node:test'
import assert from 'node:assert/strict'
import {BlobReader,ZipReader,Uint8ArrayWriter,ZipWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {defaultAction,delivery,maxBytes,planFiles} from '../web/pack.mjs'
import {archiveChoice,diagnose,prepareScripts,readArchive,recommend} from '../web/project.mjs'

const item=(path,size=4)=>({path,file:{size},action:defaultAction(path)})
async function makeZip(entries) {
  const writer=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,level:0})
  for(const [name,data,options] of entries) await writer.add(name,new BlobReader(new Blob([data])),options)
  return new File([await writer.close()],'示例.zip')
}

test('one visible ZIP is imported only when there is no project entry',()=>{
  const files=[item('工具.zip'),item('教程.pdf'),item('.git/backup.zip'),item('.ssh/launch.cmd')]
  assert.equal(archiveChoice(files),files[0])
  assert.equal(archiveChoice([...files,item('run.cmd')]),null)
  assert.equal(archiveChoice([item('manual.pdf')]),null)
  assert.throws(()=>archiveChoice([...files,item('second.ZIP')]),/多个 ZIP/)
})

test('recommendation favours root scripts and leaves ambiguous choices to the author',()=>{
  assert.equal(recommend(['安装.bat','setup.bat','Data/helper.ps1']),'安装.bat')
  assert.equal(recommend(['01-SETUP.CMD','lib/安装.bat']),'01-SETUP.CMD')
  assert.equal(recommend(['tools/install.cmd','other/install.cmd']),'')
  assert.equal(recommend(['自定义.bat','tools/install.cmd']),'')
  assert.match(diagnose([item('readme.txt')],'','tool'),/没有可运行/)
  assert.match(diagnose([item('a.cmd'),item('b.cmd')],'','tool'),/多个候选/)
  assert.match(diagnose([item('a.cmd',maxBytes+1)],'a.cmd','tool'),/16 MiB/)
  assert.match(diagnose([item('.ssh/main.py')],'','tool'),/加密/)
})

test('ordinary ZIP imports keep Community exclusions, encrypt scripts and stream external data into the delivery ZIP',async()=>{
  const input=await makeZip([['工作台/安装.bat','@exit /b 0'],['工作台/助手/main.py','pass'],
    ['工作台/资料/media.bin','data'.repeat(75000),{level:6}],['工作台/empty',''],
    ['工作台/.env.local','test-only'],['工作台/notes.txt','exclude this']])
  const info=await readArchive(input)
  try {
    assert.equal(info.prefix,'工作台/')
    info.files.find(f=>f.path==='notes.txt').action='exclude'
    const files=await prepareScripts(info.files)
    const plan=planFiles(files)
    assert.equal(await plan.encrypt[0].file.text(),'@exit /b 0')
    assert.equal(await plan.encrypt[1].file.text(),'pass')
    assert.deepEqual(plan.exclude.map(f=>f.path),['.env.local','notes.txt'])
    assert.ok(plan.external.every(f=>!(f.file instanceof Blob)))
    const chunks=[]
    await delivery({filename:'工具.exe',output:new Blob(['launcher']),files,writable:new WritableStream({write:part=>chunks.push(part.slice())})})
    const reader=new ZipReader(new BlobReader(new Blob(chunks)),{useWebWorkers:false})
    try {
      const entries=await reader.getEntries()
      assert.deepEqual(entries.map(e=>e.filename),['工具.exe','资料/media.bin','empty'])
      const media=await entries[1].getData(new Uint8ArrayWriter(),{checkCrc32:true})
      assert.equal(new TextDecoder().decode(media),'data'.repeat(75000))
    } finally {await reader.close()}
  } finally {await info.reader.close()}
})

test('reject unsafe paths, collisions, password-protected and malformed ZIPs',async()=>{
  await assert.rejects(readArchive(new Blob(['not zip'])),/无法读取 ZIP/)
  for(const entry of ['../escape.cmd','/absolute.cmd','C:/run.cmd','a/CON.bat','folder./tool.bat']) {
    await assert.rejects(readArchive(await makeZip([[entry,'exit']])),/不安全|路径|无法读取 ZIP/)
  }
  await assert.rejects(readArchive(await makeZip([['a.cmd','a'],['A.CMD','b']])),/重名/)
  await assert.rejects(readArchive(await makeZip([['a','a'],['a/b','b']])),/同名/)
  await assert.rejects(readArchive(await makeZip([['run.cmd','a',{password:crypto.randomUUID()}]])),/密码/)
  const hidden=await readArchive(await makeZip([['.ssh/install.cmd','not for delivery']]))
  try {assert.equal(hidden.files[0].action,'exclude')} finally {await hidden.reader.close()}
})

test('CRC errors block protected data or abort an unfinished external ZIP',async()=>{
  for(const path of ['install.cmd','media.bin']) {
    const zip=await makeZip([[path,'unique-fixture-data']])
    const bytes=Buffer.from(await zip.arrayBuffer())
    const at=bytes.indexOf('unique-fixture-data')
    assert.ok(at>0)
    bytes[at]^=1
    const {reader,files}=await readArchive(new Blob([bytes]))
    try {
      if(path.endsWith('.cmd')) await assert.rejects(prepareScripts(files),/校验失败/)
      else {
        let aborted=false
        const writable=new WritableStream({abort(){aborted=true}})
        await assert.rejects(delivery({filename:'run.exe',output:new Blob(['EXE']),files,writable}),/外置文件/)
        assert.ok(aborted)
      }
    } finally {await reader.close()}
  }
})

test('cancelling a streamed archive member aborts the destination without closing it',async()=>{
  const controller=new AbortController()
  let aborted=false,closed=false
  const {reader,files}=await readArchive(await makeZip([['media.bin','X'.repeat(2*1024**2)]]))
  try {
    const writable=new WritableStream({write:chunk=>{if(chunk.length>1024) controller.abort()},
      abort(){aborted=true},close(){closed=true}})
    await assert.rejects(delivery({filename:'tool.exe',output:new Blob(['launcher']),files,writable,
      signal:controller.signal}),{name:'AbortError'})
    assert.ok(aborted && !closed)
  } finally {await reader.close()}
})
