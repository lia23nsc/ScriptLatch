import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {pack} from '../web/pack.mjs'
import {start,workspace,until,run} from './support.mjs'

const launcher=readFileSync('dist/public/launcher.bin')
const sample=(path,text)=>({path,action:'encrypt',file:new Blob([text])})
const required=(path,size)=>({path,action:'external',file:{size,arrayBuffer(){throw Error('external files must not be read')}}})
async function prepare(t,files,mode='once') {
  const server=await start()
  t.after(()=>server.stop())
  const root=workspace('中文 空格 & ');
  const product=await server.admin('product',{name:'脚本验证',mode})
  const options=await server.admin('build',{product:product.id})
  const blob=await pack({launcher,entry:files[0].path,files,server:server.origin,register:()=>options})
  const file=join(root,'启动工具.exe')
  writeFileSync(file,new Uint8Array(await blob.arrayBuffer()))
  const issue=async ()=>(await server.admin('issue',{product:product.id,count:1})).codes[0]
  return {root,file,server,build:options.build,code:await issue(),state:async ()=>(await server.admin('state')).licenses[0].state}
}

test('Windows EXE: the demo CMD leaves one receipt for a single successful installation',async t=>{
  const script=readFileSync('examples/installation/check-install.cmd')
  const {file,root,code,state}=await prepare(t,[sample('check-install.cmd',script)])
  const result=join(root,'ScriptLatch-test-result.txt')
  assert.equal((await run(file,code)).exit,0)
  assert.equal(await state(),'done')
  const first=readFileSync(result,'utf8')
  assert.match(first.trim(),/^ScriptLatch OK - .+$/)
  assert.equal((await run(file,code)).exit,1)
  assert.equal(readFileSync(result,'utf8'),first)
})

test('Windows EXE: excluded script and config are neither required nor extracted',async t=>{
  const files=[sample('start.cmd','@echo off\r\nif exist "%~dp0private.cmd" exit /b 21\r\nif exist "%~dp0secrets.json" exit /b 22\r\nexit /b 0\r\n'),
    sample('helper.cmd','@exit /b 0\r\n'),
    ...['private.cmd','secrets.json'].map(path=>({path,action:'exclude',get file(){throw Error('excluded file opened')}}))]
  const {file,code,state}=await prepare(t,files)
  const result=await run(file,code)
  assert.equal(result.exit,0,result.output)
  assert.equal(await state(),'done')
})

test('Windows EXE: an incomplete transfer stops before activation',async t=>{
  const {file,code,state}=await prepare(t,[sample('setup.cmd','@exit /b 0\r\n')])
  const original=readFileSync(file)
  writeFileSync(file,original.subarray(0,original.length-11))
  const missing=await run(file,code)
  assert.equal(missing.exit,1,missing.output)
  assert.match(missing.output,/安装包/)
  assert.equal(await state(),'new')
})
test('Windows EXE: missing media, normal BAT entry, nested hard link, spent code and reapproval',async t=>{
  const media='安装资源/one.txt'
  const bat='@echo off\r\nif not exist "%~dp0media.txt" exit /b 6\r\necho installed>>"%SCRIPTLATCH_ROOT%\\runs.txt"\r\nexit /b 0\r\n'
  const {file,root,server,state,code}=await prepare(t,[sample('setup.bat',bat),required('media.txt',3),required(media,3)])
  assert.ok(!readFileSync(file).includes('echo installed'))
  const missing=await run(file,code)
  assert.equal(missing.exit,1,missing.output)
  assert.match(missing.output,/外部文件缺失/)
  assert.equal(await state(),'new')
  mkdirSync(join(root,'安装资源'))
  writeFileSync(join(root,media),'abc')
  writeFileSync(join(root,'media.txt'),'abc')
  const ok=await run(file,code)
  assert.equal(ok.exit,0,ok.output)
  assert.equal(await state(),'done')
  assert.equal((await run(file,code)).exit,1)
  assert.equal(readFileSync(join(root,'runs.txt'),'utf8').trim(),'installed')
  assert.equal(readFileSync(join(root,'media.txt'),'utf8'),'abc')
  assert.equal(readdirSync(root).filter(f=>f.startsWith('ScriptLatch-')).length,0)
  assert.equal((await run(file,'','REQUEST','重装')).exit,0)
  const {pending}=await server.admin('state')
  const replacement=await server.admin('decide',{id:pending[0].id,approve:true})
  const again=await run(file,replacement.code)
  assert.equal(again.exit,0,again.output)
  assert.equal(readFileSync(join(root,'runs.txt'),'utf8').trim().split(/\r?\n/).length,2)
})
test('Windows EXE: real PowerShell failure then retry, original script bytes preserved',async t=>{
  const ps="if (!(Test-Path .\\ok)) { Set-Content .\\ok '1'; exit 12 }\r\nexit 0"
  const {file,state,code}=await prepare(t,[sample('入口.ps1',ps)])
  const first=await run(file,code)
  assert.equal(first.exit,12,first.output)
  assert.equal(await state(),'retry')
  const retry=await run(file)
  assert.equal(retry.exit,0,retry.output)
  assert.equal(await state(),'done')
})
test('Windows EXE: relative calls between protected CMD files, paths with spaces and sidecar data',async t=>{
  const {file,root,code}=await prepare(t,[
    sample('setup.cmd','@echo off\r\ncall ".\\parts\\second step.cmd"\r\nexit /b %errorlevel%\r\n'),
    sample('parts/second step.cmd','@echo off\r\nif not exist .\\media.txt exit /b 28\r\necho ok>"%SCRIPTLATCH_ROOT%\\done.txt"\r\nexit /b 0\r\n'),
    required('media.txt',2)])
  writeFileSync(join(root,'media.txt'),'ok')
  const result=await run(file,code)
  assert.equal(result.exit,0,result.output)
  assert.equal(readFileSync(join(root,'done.txt'),'utf8').trim(),'ok')
  assert.deepEqual(readdirSync(root).sort(),['启动工具.exe','media.txt','done.txt'].sort())
})
test('Windows EXE: relative PowerShell dot-sourcing and persistent output directory',async t=>{
  const {file,root,code}=await prepare(t,[
    sample('main.ps1',"$ErrorActionPreference='Stop'\r\n. .\\lib\\check.ps1\r\nWrite-Result\r\nexit 0"),
    sample('lib/check.ps1',"function Write-Result { 'ok' | Set-Content (Join-Path $env:SCRIPTLATCH_ROOT result.txt) }")])
  const result=await run(file,code)
  assert.equal(result.exit,0,result.output)
  assert.equal(readFileSync(join(root,'result.txt'),'utf8').trim(),'ok')
})
test('Windows EXE: persisted offline license, real Python modules, two launches after server shutdown',async t=>{
  const {file,root,server,code}=await prepare(t,[
    sample('start.py',"from dep import text\nimport os\nwith open(os.path.join(os.environ['SCRIPTLATCH_ROOT'],'log.txt'), 'a') as f: f.write(text)\n"),
    sample('dep.py',"text = 'ok\\n'\n")],'offline')
  const first=await run(file,code)
  assert.equal(first.exit,0,first.output)
  await server.stop()
  for (let i=0;i<2;i++) {
    const again=await run(file)
    assert.equal(again.exit,0,again.output)
  }
  assert.equal(readFileSync(join(root,'log.txt'),'utf8').trim().split(/\r?\n/).length,3)
})
test('Windows EXE: competing launch, lost connection on success, retry reports only',async t=>{
  const ps="Add-Content .\\entered '1'\r\nwhile (!(Test-Path .\\go)) {Start-Sleep -Milliseconds 50}\r\nexit 0"
  const {file,root,server,code}=await prepare(t,[sample('wait.ps1',ps)])
  const first=run(file,code)
  try {
    await until(()=>existsSync(join(root,'entered')),10000)
    const other=await run(file,code)
    assert.match(other.output,/已有窗口/)
    await server.stop()
  } finally { writeFileSync(join(root,'go'),'1') }
  const result=await first
  assert.match(result.output,/Stage: pending/)
  const restarted=await start({data:server.data,port:Number(server.url.port)})
  t.after(()=>restarted.stop())
  const ack=await run(file)
  assert.equal(ack.exit,0,ack.output)
  assert.equal((await restarted.admin('state')).licenses[0].state,'done')
  assert.equal(readFileSync(join(root,'entered'),'utf8').trim(),'1')
})

test('Windows EXE: replacement during a pending report prevents a stale confirmation loop',async t=>{
  const ps="Add-Content .\\entered '1'\r\nwhile (!(Test-Path .\\go)) {Start-Sleep -Milliseconds 50}\r\nexit 0"
  const {file,root,server,code,build}=await prepare(t,[sample('wait.ps1',ps)])
  const first=run(file,code)
  let replacement
  try {
    await until(()=>existsSync(join(root,'entered')),10000)
    const secondDevice=await server.device()
    const {id}=await secondDevice.call('reinstall',{code,build,reason:'测试换机'})
    replacement=await server.admin('decide',{id,approve:true})
  } finally {writeFileSync(join(root,'go'),'1')}
  const result=await first
  assert.match(result.output,/Stage: closed/)
  assert.equal((await run(file,code)).exit,1)
  assert.equal(readFileSync(join(root,'entered'),'utf8').trim(),'1')
  const again=await run(file,replacement.code)
  assert.equal(again.exit,0,again.output)
  assert.equal(readFileSync(join(root,'entered'),'utf8').trim().split(/\r?\n/).length,2)
})
