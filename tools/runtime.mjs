import {execFileSync} from 'node:child_process'
import {copyFileSync,mkdirSync,readFileSync} from 'node:fs'

export function bundleRuntime() {
  if(process.platform!=='win32' || process.arch!=='x64') throw Error('请在 Windows x64 上使用 64 位 Node.js 打包')
  const license='artifacts/node-'+process.version+'-LICENSE'
  // Let Windows PowerShell load its own security modules even when invoked by PowerShell 7.
  const env={...process.env}
  delete env.PSModulePath
  const powershell=(script)=>execFileSync('powershell.exe',['-NoProfile','-Command',script],{
    env:{...env,NODE_BINARY:process.execPath,LICENSE_FILE:license,NODE_TAG:process.version},stdio:'inherit'})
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
}
