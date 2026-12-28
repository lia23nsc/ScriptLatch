import {execFileSync} from 'node:child_process'
import {copyFileSync,cpSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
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
execFileSync(resolve('dist/DesktopTests.exe'),[folder,'local',root],{stdio:'inherit',timeout:120000,windowsHide:true})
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
