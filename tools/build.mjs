import {build} from 'esbuild'
import {copyFileSync,mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {bundleRuntime} from './runtime.mjs'

mkdirSync('dist/public',{recursive:true})
const desktop=process.argv[2]==='--desktop'
if (desktop) {
  if(process.argv.length!==3) throw Error('公开版不嵌入管理地址，请在应用内设置服务器')
  bundleRuntime()
  await import('./toolkit.mjs')
}
if (!process.argv.includes('--web')) {
  // A PowerShell 7 parent may export module paths incompatible with Windows PowerShell 5.1.
  const env={...process.env}
  delete env.PSModulePath
  execFileSync('powershell.exe',['-NoProfile','-STA','-File','tools/windows.ps1',...(desktop?['-Desktop']:[])],{stdio:'inherit',env})
}
for (const name of ['index.html','style.css','mark.svg']) copyFileSync('web/'+name,'dist/public/'+name)
copyFileSync('LICENSE','dist/public/LICENSE.txt')
copyFileSync('THIRD_PARTY.md','dist/public/THIRD_PARTY.txt')
copyFileSync('server/schema.sql','dist/schema.sql')
await Promise.all([
  build({entryPoints:['web/app.mjs'],outfile:'dist/public/app.js',bundle:true,format:'esm',minify:true}),
  build({entryPoints:['server/local.mjs'],outfile:'dist/local.mjs',bundle:true,platform:'node',format:'esm',target:'node24'}),
  build({entryPoints:['server/worker.mjs'],outfile:'dist/worker.mjs',bundle:true,format:'esm',target:'es2022',minify:true}),
  desktop && build({entryPoints:['tools/deploy-desktop.mjs'],outfile:'dist/deploy.mjs',bundle:true,platform:'node',format:'esm',target:'node24'})
])
console.log('Built dist/')
