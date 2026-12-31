import {execFileSync} from 'node:child_process'
import {copyFileSync,cpSync,mkdirSync,readdirSync,readFileSync,writeFileSync,openSync,writeSync,closeSync,unlinkSync,readSync,statfsSync,statSync} from 'node:fs'
import assert from 'node:assert/strict'
import {ZipReader,BlobReader,Uint8ArrayWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {resolve} from 'node:path'
import {workspace} from '../tests/support.mjs'

const folder=workspace('desktop')
const root=resolve(process.env.SL_TEST_DIST || 'dist')
console.log('Desktop test output',folder)
// Drive the real deployment helper behind the native wizard, replacing only Wrangler.
// There is no fallback to a network-capable CLI in this test directory.
const fixture=resolve(folder,'offline')
const cli=resolve(fixture,'node_modules/wrangler/wrangler-dist')
mkdirSync(cli,{recursive:true})
copyFileSync('tests/wrangler-fixture.cjs',resolve(cli,'cli.js'))
writeFileSync(resolve(cli,'package.json'),'{"type":"commonjs"}')
for(const file of ['runtime','public','schema.sql','worker.mjs','Cloudflare.zip'])
  cpSync(resolve(root,file),resolve(fixture,file),{recursive:true})
copyFileSync(resolve(root,'deploy.mjs'),resolve(fixture,'helper.mjs'))
copyFileSync('tests/gateway-fixture.mjs',resolve(fixture,'gateway-fixture.mjs'))
writeFileSync(resolve(fixture,'deploy.mjs'),"process.env.SLC_TOOLS=import.meta.dirname;await import(process.argv[2]==='gateway'?'./gateway-fixture.mjs':'./helper.mjs')\n")
execFileSync(resolve('dist/DesktopTests.exe'),[folder,'account',root],{stdio:'inherit',timeout:100000,windowsHide:true})
if(process.argv.includes('--account')) process.exit(0)
const large=process.argv.includes('--large-folder')
const sealed=process.argv.includes('--large-protected')
const input=sealed?resolve(folder,'protected-large','data.bin'):resolve(folder,'large','media.bin')
const copy=sealed?resolve(folder,'protected-large_交付','protected-large.sldata'):resolve(folder,'large_交付','media.bin')
const positions=[0,2**32+1,2**33+3,15*1024**3+36]
if(large || sealed) {
  const disk=statfsSync(folder)
  assert.ok(disk.bavail*disk.bsize>(sealed?36:20)*1024**3,'Not enough free disk for optional large folder test')
  if(sealed) {
    mkdirSync(resolve(folder,'protected-large'))
    writeFileSync(resolve(folder,'protected-large','verify.ps1'),[
      "$f=[IO.File]::OpenRead((Join-Path $PSScriptRoot 'data.bin'))",
      'try {',
      'if ($f.Length -ne '+(positions.at(-1)+1)+') {exit 3}',
      ...positions.map((at,i)=>'$f.Position='+at+'; if ($f.ReadByte() -ne '+(71+i)+') {exit 4}'),
      '} finally {$f.Dispose()}',
      "Set-Content -LiteralPath (Join-Path $env:SCRIPTLATCH_ROOT 'done.txt') -Value OK -Encoding ASCII",
      'exit 0'
    ].join('\r\n'))
  } else {
    mkdirSync(resolve(folder,'large'))
    writeFileSync(resolve(folder,'large','run.cmd'),'@exit /b 0\r\n')
  }
  writeFileSync(input,'',{flag:'wx'})
  execFileSync('fsutil.exe',['sparse','setflag',input,'1'],{windowsHide:true})
  const fd=openSync(input,'r+')
  try {positions.forEach((at,i)=>writeSync(fd,Buffer.from([71+i]),0,1,at))}
  finally {closeSync(fd)}
}
const temp=resolve(folder,'client-temp')
mkdirSync(temp)
try {
  execFileSync(resolve('dist/DesktopTests.exe'),[folder,'local',root],{stdio:'inherit',timeout:sealed?1200000:large?420000:160000,windowsHide:true,
    env:{...process.env,TEMP:temp,TMP:temp}})
  assert.deepEqual(readdirSync(temp).filter(name=>/^ScriptLatch-[0-9a-f]{16}$/i.test(name)),[])
  if(large || sealed) {
    for(const path of sealed?[input]:[input,copy]) {
      assert.equal(statSync(path).size,15*1024**3+37)
      const fd=openSync(path,'r'),byte=Buffer.alloc(1)
      try {positions.forEach((at,i)=>{
        assert.equal(readSync(fd,byte,0,1,at),1)
        assert.equal(byte[0],71+i)
      })} finally {closeSync(fd)}
    }
    console.log('PASS: source and delivered markers at start, beyond 4 GiB, beyond 8 GiB and final byte.')
  }
} finally {
  if(large || sealed) for(const path of [input,copy]) {
    try {unlinkSync(path)} catch(e) {if(e.code!=='ENOENT') throw e}
  }
}
const files=readdirSync(folder)
assert.equal(files.filter(name=>name.endsWith('.exe')).length,2,'保留示例和外置资源版本的 EXE')
const read=name=>readFileSync(resolve(folder,name))
const zip=new ZipReader(new BlobReader(new Blob([read(files.find(name=>name.endsWith('.zip')))])),{useWebWorkers:false})
try {
  const entries=await zip.getEntries()
  assert.deepEqual(entries.map(e=>e.filename),['entry.exe','resource.txt'])
  const content=async e=>Buffer.from(await e.getData(new Uint8ArrayWriter(),{checkSignature:true}))
  assert.deepEqual(await content(entries[0]),read('entry.exe'))
  assert.equal((await content(entries[1])).toString(),'media')
  console.log('PASS: EXEs and verified ZIP retained after closing the window.')
} finally {await zip.close()}
