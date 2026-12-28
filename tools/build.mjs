import {build} from 'esbuild'
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {bundleRuntime} from './runtime.mjs'
import {windowsVersion} from './version.mjs'
import {gatewayTemplates} from './gateway.mjs'

const {version}=JSON.parse(readFileSync('package.json','utf8'))
const {assembly}=windowsVersion(version)
mkdirSync('dist/public',{recursive:true})
const desktop=process.argv[2]==='--desktop'
if (desktop) {
  if(process.argv.length!==3) throw Error('公开版不嵌入管理地址，请在应用内设置服务器')
  bundleRuntime()
  await import('./toolkit.mjs')
}
if (!process.argv.includes('--web')) {
  mkdirSync('artifacts',{recursive:true})
  writeFileSync('artifacts/Version.cs','using System.Reflection;\n'+
    '[assembly:AssemblyVersion("'+assembly+'")]\n'+
    '[assembly:AssemblyFileVersion("'+assembly+'")]\n'+
    '[assembly:AssemblyInformationalVersion("'+version+'")]\n')
  // A PowerShell 7 parent may export module paths incompatible with Windows PowerShell 5.1.
  const env={...process.env}
  delete env.PSModulePath
  execFileSync('powershell.exe',['-NoProfile','-STA','-File','tools/windows.ps1',...(desktop?['-Desktop']:[])],{stdio:'inherit',env})
}
writeFileSync('dist/public/index.html',readFileSync('web/index.html','utf8').replace('__SCRIPTLATCH_VERSION__',version))
for (const name of ['style.css','mark.svg']) copyFileSync('web/'+name,'dist/public/'+name)
copyFileSync('LICENSE','dist/public/LICENSE.txt')
copyFileSync('THIRD_PARTY.md','dist/public/THIRD_PARTY.txt')
copyFileSync('server/schema.sql','dist/schema.sql')
await Promise.all([
  build({entryPoints:['web/app.mjs'],outfile:'dist/public/app.js',bundle:true,format:'esm',minify:true}),
  build({entryPoints:['server/local.mjs'],outfile:'dist/local.mjs',bundle:true,platform:'node',format:'esm',target:'node24'}),
  build({entryPoints:['server/worker.mjs'],outfile:'dist/worker.mjs',bundle:true,format:'esm',target:'es2022',minify:true}),
  desktop && build({entryPoints:['tools/deploy-desktop.mjs'],outfile:'dist/deploy.mjs',bundle:true,platform:'node',format:'esm',target:'node24',
    define:{SL_GATEWAY_FILES:JSON.stringify(gatewayTemplates()),SL_NL_LOCK:JSON.stringify(readFileSync('tools/netlify/package-lock.json','utf8')),
      SL_NL_PACKAGE:JSON.stringify(readFileSync('tools/netlify/package.json','utf8'))}})
])
console.log('Built dist/')
