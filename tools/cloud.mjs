// Only an explicit deploy command creates remote resources.
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {staticFiles,validName,workerProject} from './cloud-core.mjs'

process.env.WRANGLER_SEND_METRICS='false'
const [action='check',arg]=process.argv.slice(2)
const local=action==='check'
const name=arg??(local?'scriptlatch-check':undefined)
if (!['check','init','deploy'].includes(action) || !validName(name))
  throw Error('npm run cloud -- check | init <worker-name> | deploy <worker-name>')
mkdirSync('artifacts',{recursive:true})
const root=local?mkdtempSync(resolve('artifacts/worker-check-')):resolve('private/cloud',name)
const project=workerProject(root,name)
const {config,keys,script,schema,destination,database}=project
const persist=join(root,'.state')
const run=(...args)=>execFileSync(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),
  ...args,'--config',config],{stdio:'inherit'})
if(action==='init'||local) await project.init({local})
if(action==='init') {
  console.log('已生成独立部署配置。请安全备份整个目录，不要将它提交到 Git。',root)
} else if (local) {
  const secrets=project.prepare()
  run('deploy','--dry-run','--secrets-file',keys,'--outdir',join(root,'dry'))
  run('d1','execute','DB','--local','--file',schema,'--persist-to',persist,'--yes')
  const {unstable_dev}=await import('wrangler')
  const dev=await unstable_dev(script,{config,local:true,ip:'127.0.0.1',port:0,
    persist:true,persistTo:persist,vars:secrets,logLevel:'error',inspect:false,
    experimental:{forceLocal:true,disableExperimentalWarning:true,disableDevRegistry:true}})
  try {
    const origin='http://127.0.0.1:'+dev.port
    const page=await fetch(origin+'/')
    assert.equal(page.status,200)
    assert.match(await page.text(),/ScriptLatch/)
    for (const file of staticFiles.slice(1)) {
      const res=await fetch(origin+'/'+file)
      assert.equal(res.status,200,file)
      assert.deepEqual(Buffer.from(await res.arrayBuffer()),readFileSync(join(destination,file)))
    }
    const suites=['tests/service.test.mjs']
    if(process.platform==='win32') suites.push('tests/routing.test.mjs')
    execFileSync(process.execPath,['--test','--test-concurrency=1',...suites],{
      env:{...process.env,SL_TEST_ORIGIN:origin,SL_TEST_ADMIN:secrets.ADMIN_TOKEN},stdio:'inherit'})
    console.log('Cloudflare 本地验证通过，未部署公网服务。')
  } finally { await dev.stop() }
} else {
  // Explicit operator invocation only. Reuse this specific D1 database and secret set on updates.
  console.log('将部署至 Cloudflare Workers：'+name+'，数据库：'+database)
  await project.deploy(run)
  console.log('请在本机配置中读取 ADMIN_TOKEN，并备份配置目录。',keys)
}
