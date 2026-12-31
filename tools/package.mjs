// Build the maintainer's offline-ready Windows kit from an explicit allowlist.
// Never walk the user's workspace, the service directory or deployment state.
import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {ZipWriter,Uint8ArrayReader,Uint8ArrayWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {bundleRuntime} from './runtime.mjs'
import {windowsVersion} from './version.mjs'

const desktop=process.argv.includes('--desktop')
const {version}=JSON.parse(readFileSync('package.json','utf8'))
const {msi,assembly}=windowsVersion(version)
if(!readFileSync('dist/public/index.html','utf8').includes('<b>'+version+'</b>'))
  throw Error('管理台版本不匹配，请重新构建')
const files=[desktop?'ScriptLatch Community.exe':'ScriptLatch.exe','public/launcher.bin']
const versions=execFileSync('powershell.exe',['-NoProfile','-Command',
  "Get-Item -LiteralPath "+files.map(f=>"'dist/"+f+"'").join(',')+" | ForEach-Object { $_.VersionInfo.FileVersion }"],
  {encoding:'utf8'}).trim().split(/\r?\n/)
if(versions.length!==files.length || versions.some(v=>v!==assembly))
  throw Error('Windows 程序版本不匹配，请重新构建')
const name=(desktop?'ScriptLatch-Community-':'ScriptLatch-Community-Browser-')+version+'-win-x64'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
bundleRuntime()
const appFiles=desktop?['ScriptLatch Community.exe','Cloudflare.zip','deploy.mjs','worker.mjs','jose-jwt.dll','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.Wpf.dll',
  'WebView2Loader.dll','WebView2-LICENSE.txt','Quickstart.txt']:['ScriptLatch.exe','使用说明.txt']
if(desktop) copyFileSync('docs/desktop.txt','dist/Quickstart.txt')
else copyFileSync('docs/quickstart.txt','dist/使用说明.txt')
const bin=[...appFiles,'local.mjs','schema.sql','runtime/node.exe','runtime/LICENSE',
  ...['index.html','style.css','mark.svg','app.js','launcher.bin','LICENSE.txt','THIRD_PARTY.txt'].map(n=>'public/'+n)]
const source=['.gitignore','README.md','LICENSE','THIRD_PARTY.md','package.json','package-lock.json']
for (const [directory,files] of Object.entries({
  desktop:'AdminLogin.cs CloudDeployment.cs CommunitySettings.cs DeliveryFolder.cs ProjectFiles.cs ArchiveFiles.cs Desktop.cs GatewayPanel.cs ServerWindow.cs ServerWindow.xaml LocalService.cs Window.xaml Setup.wxs',
  'examples/installation':'check-install.cmd',
  docs:'activation.md deploy.md quickstart.txt desktop.txt preview.png delivery.png demo.gif',
  gateway:'activation.js check.js index.html netlify.toml site.css',
  server:'activation.mjs api.mjs crypto.mjs keys.mjs local.mjs schema.sql worker.mjs',
  windows:'DataBlocks.cs Device.cs Manager.cs Package.cs Payload.cs Runner.cs Scripts.cs Session.cs Shell.cs Shell.xaml Viewer.cs Viewer.xaml',
  web:'app.mjs data.mjs index.html mark.svg pack.mjs project.mjs style.css',
  tools:'build.mjs cloud.mjs cloud-core.mjs community-cloud.mjs deploy-desktop.mjs gateway.mjs gateway-session.mjs gateway-switch.mjs netlify-cli.mjs netlify-gateway.mjs toolkit.mjs windows.ps1 package.mjs runtime.mjs test-desktop.mjs version.mjs',
  'tools/netlify':'package.json package-lock.json',
  tests:'DesktopTests.cs ProjectTests.cs Dialogs.cs RouteProbe.cs ViewerTests.cs community.test.mjs delivery.test.mjs files.test.mjs gateway-fixture.mjs gateway.test.mjs netlify.test.mjs project.test.mjs routing.test.mjs service.test.mjs support.mjs ui.mjs windows.test.mjs wrangler-fixture.cjs zip64.mjs'
})) {
  for (const file of files.split(' ')) source.push(directory+'/'+file)
}
async function zip(entries) {
  const archive=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,level:6})
  for(const [path,from] of entries) {
    if(!existsSync(from)) throw Error('未找到 '+from+'，请先执行 npm run '+(desktop?'build:desktop':'build'))
    await archive.add(path,new Uint8ArrayReader(readFileSync(from)))
  }
  return archive.close()
}
function checksum(file) {
  const bytes=readFileSync('artifacts/'+file), hash=sha(bytes)
  writeFileSync('artifacts/'+file+'.sha256',hash+'  '+file+'\n')
  console.log(file,bytes.length,'bytes\nSHA-256',hash)
}
if(desktop) {
  writeFileSync('dist/Source.zip',await zip(source.map(path=>[path,path])))
  bin.push('Source.zip')
}
const entries=bin.map(path=>[name+'/'+path,join('dist',path)])
if(!desktop) for(const path of source) entries.push([name+'/source/'+path,path])
writeFileSync('artifacts/'+name+'.zip',await zip(entries))
checksum(name+'.zip')
if(desktop) {
  const env={...process.env}
  delete env.PSModulePath
  execFileSync('powershell.exe',['-NoProfile','-STA','-File','tools/windows.ps1','-Installer',
    '-OutputName',name,'-ProductVersion',msi],{stdio:'inherit',env})
  checksum(name+'.msi')
}
