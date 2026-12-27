// Build the maintainer's offline-ready Windows kit from an explicit allowlist.
// Never walk the user's workspace, the service directory or deployment state.
import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {ZipWriter,Uint8ArrayReader,Uint8ArrayWriter} from '@zip.js/zip.js/lib/zip-core.js'

if(process.platform!=='win32' || process.arch!=='x64') throw Error('请在 Windows x64 上使用 64 位 Node.js 打包')
const {version}=JSON.parse(readFileSync('package.json','utf8'))
const name='ScriptLatch-'+version+'-win-x64'
const license='artifacts/node-'+process.version+'-LICENSE'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
// Let Windows PowerShell load its own security modules even when invoked by PowerShell 7.
delete process.env.PSModulePath
const powershell=(script)=>execFileSync('powershell.exe',['-NoProfile','-Command',script],{
  env:{...process.env,NODE_BINARY:process.execPath,LICENSE_FILE:license,NODE_TAG:process.version},stdio:'inherit'})
mkdirSync('dist/runtime',{recursive:true})
mkdirSync('artifacts',{recursive:true})
powershell([
  "$ErrorActionPreference='Stop'",
  '$signature=Get-AuthenticodeSignature -LiteralPath $env:NODE_BINARY',
  'if ($signature.Status -ne "Valid" -or $signature.SignerCertificate.Subject -notmatch "OpenJS Foundation") { throw "Use an official signed Node.js binary" }',
  'if (!(Test-Path -LiteralPath $env:LICENSE_FILE)) { $ProgressPreference="SilentlyContinue"; Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/nodejs/node/$env:NODE_TAG/LICENSE" -OutFile $env:LICENSE_FILE -TimeoutSec 60 }'
].join('; '))
if(!readFileSync(license,'utf8').startsWith('Node.js is licensed')) throw Error('Node.js LICENSE is missing')
copyFileSync(process.execPath,'dist/runtime/node.exe')
copyFileSync(license,'dist/runtime/LICENSE')
copyFileSync('docs/quickstart.txt','dist/使用说明.txt')
const bin=['ScriptLatch.exe','local.mjs','schema.sql','使用说明.txt','runtime/node.exe','runtime/LICENSE',
  ...['index.html','style.css','mark.svg','app.js','launcher.bin','LICENSE.txt','THIRD_PARTY.txt'].map(n=>'public/'+n)]
const source=['.gitignore','README.md','LICENSE','THIRD_PARTY.md','package.json','package-lock.json']
for (const [directory,files] of Object.entries({
  docs:'activation.md deploy.md quickstart.txt preview.png',
  gateway:'activation.js check.js index.html netlify.toml site.css',
  server:'activation.mjs api.mjs crypto.mjs keys.mjs local.mjs schema.sql worker.mjs',
  windows:'Device.cs Manager.cs Package.cs Runner.cs Scripts.cs Session.cs Shell.cs Shell.xaml',
  web:'app.mjs index.html mark.svg pack.mjs style.css',
  tools:'build.mjs cloud.mjs gateway.mjs windows.ps1 package.mjs',
  tests:'Dialogs.cs delivery.test.mjs gateway.test.mjs service.test.mjs support.mjs ui.mjs windows.test.mjs zip64.mjs'
})) {
  for (const file of files.split(' ')) source.push(directory+'/'+file)
}
const archive=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,level:6})
async function add(path,from) {
  if(!existsSync(from)) throw Error('未找到 '+from+'，请先执行 npm run build')
  await archive.add(name+'/'+path,new Uint8ArrayReader(readFileSync(from)))
}
for(const path of bin) await add(path,join('dist',path))
for(const path of source) await add('source/'+path,path)
const bytes=await archive.close()
const dest='artifacts/'+name+'.zip'
writeFileSync(dest,bytes)
writeFileSync(dest+'.sha256',sha(bytes)+'  '+name+'.zip\n')
console.log(dest,bytes.length,'bytes\nSHA-256',sha(bytes))
