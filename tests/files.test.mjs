import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {BlobReader,ZipReader,ZipWriter,Uint8ArrayWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {applyScope,defaultAction,delivery,pack,planFiles,validate,maxBytes} from '../web/pack.mjs'
import {readArchive} from '../web/project.mjs'
import {dataSize,encryptedStream} from '../web/data.mjs'
import {workspace,start,run} from './support.mjs'

const tmp=workspace('files')
const viewer=join(tmp,'ViewerTests.exe')
const fx=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319')
execFileSync(join(fx,'csc.exe'),['/nologo','/codepage:65001','/utf8output','/platform:x64','/target:exe','/out:'+viewer,
  '/lib:'+join(fx,'WPF'),'/reference:PresentationCore.dll,PresentationFramework.dll,WindowsBase.dll,System.Xaml.dll',
  join('tests','ViewerTests.cs')],{windowsHide:true,encoding:'utf8'})
execFileSync(viewer,['--images',tmp],{windowsHide:true})
const file=(path,value)=>({path,action:'encrypt',file:new Blob([value])})
const launcher=readFileSync(resolve(process.env.SL_TEST_DIST||'dist','public/launcher.bin'))

function pdf(paddingKiB=0) {
  // Two deterministic pages, a stock PDF font and vector shapes, no external assets.
  const stream=page=>{
    const commands='0.11 0.31 0.87 rg 0 0 612 14 re f 50 330 48 5 re f\n'+
      'BT /F1 14 Tf 50 292 Td (S C R I P T L A T C H    /    0'+page+') Tj ET\n'+
      '0.06 0.13 0.25 rg BT /F1 32 Tf 50 208 Td (Project handbook) Tj ET\n'+
      '0.31 0.39 0.51 rg BT /F1 15 Tf 50 160 Td (For authorized viewing only.) Tj ET\n'
    return '<< /Length '+commands.length+' >>\nstream\n'+commands+'endstream'
  }
  const items=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    ...[5,6].map(n=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 396] /Resources << /Font << /F1 7 0 R >> >> /Contents '+n+' 0 R >>'),
    stream(1),stream(2),'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  // Move the page objects and cross-reference table beyond the first block.
  let text='%PDF-1.4\n'+('%'+'.'.repeat(1022)+'\n').repeat(paddingKiB),xref='xref\n0 8\n0000000000 65535 f \n'
  for(const [i,item] of items.entries()) {
    xref+=String(text.length).padStart(10,'0')+' 00000 n \n'
    text+=(i+1)+' 0 obj\n'+item+'\nendobj\n'
  }
  return text+xref+'trailer\n<< /Root 1 0 R /Size 8 >>\nstartxref\n'+text.length+'\n%%EOF\n'
}
const images=['png','jpeg','bmp','gif'].map(ext=>file('样图/示例.'+ext,readFileSync(join(tmp,'test.'+ext))))
const documents=[file('交付手册.pdf',pdf()),...images,file('附件/资料.dat','test-only-unsaved')]

async function create(t,files,{view=true,mode='once'}={}) {
  const server=await start()
  t.after(()=>server.stop())
  const root=workspace('资料 测试')
  const product=await server.admin('product',{name:'测试包',mode})
  const registration=await server.admin('build',{product:product.id})
  const filename='项目.exe',exe=join(root,filename)
  let data
  const output=await pack({filename,files,launcher,view,entry:view?'':'setup.cmd',server:server.origin,
    register:()=>registration,onData:value=>{data=value}})
  writeFileSync(exe,Buffer.from(await output.arrayBuffer()))
  const code=(await server.admin('issue',{product:product.id,count:1})).codes[0]
  const state=async()=>(await server.admin('state')).licenses[0].state
  const deliver=async()=>{
    const blob=await delivery({output,filename,files,data})
    const reader=new ZipReader(new BlobReader(blob),{useWebWorkers:false})
    try {
      const entries=await reader.getEntries()
      assert.deepEqual(entries.map(e=>e.filename),[filename,'项目.sldata'])
      const bytes=await entries[1].getData(new Uint8ArrayWriter(),{checkCrc32:true})
      assert.equal(bytes.length,data.size)
      writeFileSync(join(root,data.path),bytes)
      return Buffer.from(bytes)
    } finally {await reader.close()}
  }
  const open=async(kind='mixed',input=code,screen=false)=>{
    const proc=spawn(viewer,[exe,kind,...(screen?[join(tmp,'viewer.png')]:[])],{windowsHide:true,timeout:45000})
    let out=''
    for(const channel of [proc.stdout,proc.stderr]) channel.on('data',part=>out+=part.toString())
    proc.stdin.end(input+'\n')
    const [exit]=await once(proc,'close')
    assert.equal(exit,0,out)
    return out
  }
  return {exe,root,server,code,state,open,deliver,data}
}

test('presets keep exclusions including manually excluded files and never make a private file external',()=>{
  const files=['a.cmd','zero','a.pdf','library.dll','installer.exe','foo.zip','.env.local','ignore.key','omit.cpp'].map(path=>({...file(path,'sample'),action:defaultAction(path)}))
  files[8].action='exclude'
  applyScope(files,'all')
  assert.deepEqual(files.map(f=>f.action),[...Array(6).fill('encrypt'),...Array(3).fill('exclude')])
  files[7].action='encrypt'
  applyScope(files,'scripts')
  assert.deepEqual(files.map(f=>f.action),['encrypt',...Array(5).fill('external'),'exclude','encrypt','exclude'])
  assert.deepEqual(planFiles(files).review.map(f=>f.path),['ignore.key'])
  assert.throws(()=>validate([file('a.bin','test')],'',{view:true}),/没有可查看/)
  assert.throws(()=>validate([images[0],{...images[1],action:'external'}],'',{view:true}),/明文外置/)
  assert.throws(()=>validate(documents,'go.cmd',{view:true}),/不能运行/)
  assert.throws(()=>validate([images[0],file('样图','test')],'',{view:true}),/重名/)
  assert.equal(dataSize(15*1024**3+37),15*1024**3+37+28*(15*1024+1))
})

test('restricted package renders real PDF pages and four image formats without exporting or invoking unsupported files',async t=>{
  const {exe,root,code,state,open}=await create(t,documents)
  const bytes=readFileSync(exe)
  for(const value of ['%PDF-1.4','test-only-unsaved','交付手册.pdf','项目手册']) assert.ok(!bytes.includes(value))
  const denied=await run(exe,code)
  assert.equal(denied.exit,1)
  assert.match(denied.output,/内置查看器/)
  assert.equal(await state(),'new')
  const first=await open('mixed',code,true)
  assert.match(first,/Stage: pending/)
  assert.equal(await state(),'running')
  assert.deepEqual(readdirSync(root),['项目.exe'])
  const finish=await run(exe)
  assert.equal(finish.exit,0,finish.output)
  assert.equal(await state(),'done')
  await assert.rejects(open(),/旧码|再次执行/)
  assert.deepEqual(readdirSync(root),['项目.exe'])
  console.log('Watermarked WPF preview:',join(tmp,'viewer.png'))
})

test('the actual launcher opens the viewer, confirms when closed and requires a new code',async t=>{
  const {open,root,state}=await create(t,[file('first.dat','unavailable'),documents[0]])
  assert.match(await open('launcher'),/Confirmed by the launcher/)
  assert.equal(await state(),'done')
  await assert.rejects(open(),/旧码/)
  assert.deepEqual(readdirSync(root),['项目.exe'])
})

test('invalid PDF cannot complete a viewing session',async t=>{
  const {open,state}=await create(t,[file('example.pdf','broken')])
  assert.match(await open('broken'),/Stage: claiming/)
  assert.equal(await state(),'running')
})

test('large encrypted ZIP export opens with an offline permit, requires matching sidecar, never saves documents',async t=>{
  const files=[file('交付手册.pdf',pdf(16*1024)),...images,file('other.dat','unsupported')]
  const {exe,root,server,state,open,deliver,data}=await create(t,files,{mode:'offline'})
  await assert.rejects(open(),/缺失|同一目录/)
  assert.equal(await state(),'new')
  const bytes=await deliver()
  assert.ok(!bytes.includes('%PDF-') && !bytes.includes('交付手册.pdf'))
  assert.ok(!readFileSync(exe).includes(data.key))
  assert.match(await open(),/Stage: active/)
  assert.equal(await state(),'active')
  await server.stop()
  assert.match(await open('mixed',''),/Stage: active/)
  bytes[25]^=1
  writeFileSync(join(root,data.path),bytes)
  assert.match(await open('broken',''),/Stage: active/)
  assert.deepEqual(readdirSync(root).sort(),['项目.exe','项目.sldata'])
})

test('file count alone can trigger encrypted data with empty records beside one viewable item',async t=>{
  const empty=Array.from({length:512},(_,n)=>file('empty/'+n+'.dat',''))
  const files=[...empty,images[0]]
  assert.equal(planFiles(files.slice(1)).sidecar,false)
  const {open,deliver,data}=await create(t,files)
  const bytes=await deliver()
  assert.equal(bytes.length,dataSize(images[0].file.size))
  assert.equal(data.files.length,513)
  assert.match(await open('single'),/Stage: pending/)
})

test('cancellation stops an encrypted write even with a paused downstream reader', {timeout:6000},async()=>{
  const controller=new AbortController()
  const key=crypto.getRandomValues(new Uint8Array(32))
  const files=[file('media',new Uint8Array(3*1024**2))]
  const reader=encryptedStream(files,key,controller.signal).getReader()
  assert.equal((await reader.read()).value.length,12)
  controller.abort()
  await assert.rejects(reader.closed,{name:'AbortError'})
  const other=new AbortController()
  let written=0,closed=false,aborted=false
  const writable=new WritableStream({
    write(chunk){written+=chunk.length;if(written>1024**2) other.abort()},
    abort(){aborted=true},close(){closed=true}
  })
  const data={path:'test.sldata',size:dataSize(files[0].file.size),key,files}
  await assert.rejects(delivery({filename:'test.exe',output:new Blob(['test']),files:[],data,writable,signal:other.signal}),{name:'AbortError'})
  assert.ok(aborted && !closed)
})

test('a truncated or oversized input fails before a valid encrypted ZIP is finalized',async()=>{
  for(const actual of [2,4]) {
    const source={size:3,stream:()=>new Blob([new Uint8Array(actual)]).stream()}
    const data={path:'safe.sldata',size:dataSize(3),key:crypto.getRandomValues(new Uint8Array(32)),
      files:[{path:'input.bin',file:source}]}
    let closed=false,aborted=false
    const writable=new WritableStream({abort(){aborted=true},close(){closed=true}})
    await assert.rejects(delivery({filename:'safe.exe',output:new Blob(['test']),files:[],data,writable}),/input\.bin/)
    assert.ok(aborted && !closed)
  }
})

test('streaming protected ZIP input rejects corrupted and reordered blocks before running, then retries once',async t=>{
  const media=new Uint8Array(maxBytes+13)
  media[0]=87
  media[media.length-1]=13
  const archive=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false})
  const script='@echo off\r\nif not exist "%~dp0sub\\data.bin" exit /b 5\r\nfor %%f in ("sub\\data.bin") do if not "%%~zf"=="'+media.length+'" exit /b 6\r\necho OK>>"%SCRIPTLATCH_ROOT%\\receipt.txt"\r\n'
  for(const [name,value] of [['setup.cmd',script],['sub/data.bin',media],['zero.bin','']])
    await archive.add(name,new BlobReader(new Blob([value])))
  const {reader,files}=await readArchive(new Blob([await archive.close()]))
  t.after(()=>reader.close())
  applyScope(files,'all')
  const {exe,root,code,state,deliver,data}=await create(t,files,{view:false})
  const bytes=await deliver()
  const path=join(root,data.path)
  const fail=async corrupted=>{
    writeFileSync(path,corrupted)
    const result=await run(exe,code)
    assert.equal(result.exit,1,result.output)
    assert.ok(!existsSync(join(root,'receipt.txt')))
    assert.deepEqual(readdirSync(root).sort(),['项目.exe','项目.sldata'])
  }
  await fail(bytes.subarray(1))
  assert.equal(await state(),'new')
  const broken=Buffer.from(bytes)
  broken[broken.length-1]^=1
  await fail(broken)
  assert.equal(await state(),'running')
  const block=dataSize(1024*1024),at=dataSize(script.length)
  const reordered=Buffer.from(bytes)
  bytes.copy(reordered,at,at+block,at+2*block)
  await fail(reordered)
  writeFileSync(path,bytes)
  const ok=await run(exe)
  assert.equal(ok.exit,0,ok.output)
  assert.equal(await state(),'done')
  assert.equal((await run(exe,code)).exit,1)
  assert.equal(readFileSync(join(root,'receipt.txt'),'utf8').trim(),'OK')
})
