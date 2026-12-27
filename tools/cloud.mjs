// No arguments or "check" never create remote resources. Production secrets and
// D1 IDs belong to the operator, outside of the static asset directory.
import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {newSecrets} from '../server/keys.mjs'
import {activationOrigin} from '../server/activation.mjs'

process.env.WRANGLER_SEND_METRICS='false'
const [action='check',name='scriptlatch']=process.argv.slice(2)
if (!['check','init','deploy'].includes(action) || !/^[a-z][a-z0-9-]{1,46}[a-z0-9]$/.test(name)) {
  throw Error('npm run cloud -- check | init <worker-name> | deploy <worker-name>')
}
const local=action==='check'
mkdirSync('artifacts',{recursive:true})
const root=local?mkdtempSync(resolve('artifacts/worker-check-')):resolve('private/cloud',name)
const config=join(root,'wrangler.json')
const keys=join(root,'secrets.json')
const persist=join(root,'.state')
const script=join(root,'worker.mjs')
const database=name+'-licenses'
const staticFiles=['index.html','app.js','style.css','mark.svg','launcher.bin','LICENSE.txt','THIRD_PARTY.txt']
const run=(...args)=>execFileSync(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),
  ...args,'--config',config],{stdio:'inherit'})
function configure(databaseId) {
  const origin=activationOrigin(existsSync(config)?JSON.parse(readFileSync(config,'utf8')).vars?.ACTIVATION_ORIGIN:undefined)
  const settings={name,main:'worker.mjs',compatibility_date:'2026-09-01',workers_dev:true,preview_urls:false,
    assets:{directory:'./public',binding:'ASSETS',run_worker_first:true},
    d1_databases:databaseId?[{binding:'DB',database_name:database,database_id:databaseId}]:[]}
  if (origin) settings.vars={ACTIVATION_ORIGIN:origin}
  writeFileSync(config,JSON.stringify(settings,null,2))
}
if (action==='init' || local) {
  mkdirSync(root,{recursive:true})
  if (existsSync(keys) || existsSync(config)) throw Error('已有配置。不要覆盖现有服务密钥，请使用原有目录。')
  writeFileSync(keys,JSON.stringify(await newSecrets(),null,2),{flag:'wx',mode:0o600})
  configure(local?crypto.randomUUID():null)
  if (!local) {
    console.log('已在本地生成独立部署配置。请安全备份整个目录，不要将它提交到 Git。',root)
    process.exit(0)
  }
}
if(!existsSync(config) || !existsSync(keys)) throw Error('请先执行 init，已有部署请恢复原配置与密钥。')
const secrets=JSON.parse(readFileSync(keys,'utf8'))
assert.deepEqual(Object.keys(secrets).sort(),['ADMIN_TOKEN','KEY_SECRET','SIGNING_JWK'])
assert.ok(secrets.ADMIN_TOKEN?.length>=32 && secrets.KEY_SECRET?.length>=32 && JSON.parse(secrets.SIGNING_JWK).d)
const destination=join(root,'public')
mkdirSync(destination,{recursive:true})
for(const file of staticFiles) copyFileSync(join('dist/public',file),join(destination,file))
copyFileSync('dist/worker.mjs',script)
assert.deepEqual(readdirSync(destination).sort(),staticFiles.sort(),'部署目录中有未识别的文件')
const schema=resolve('dist/schema.sql')

if (local) {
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
    execFileSync(process.execPath,['--test','tests/service.test.mjs'],{
      env:{...process.env,SL_TEST_ORIGIN:origin,SL_TEST_ADMIN:secrets.ADMIN_TOKEN},stdio:'inherit'})
    console.log('Cloudflare 本地验证通过，未部署公网服务。')
  } finally { await dev.stop() }
} else {
  // Explicit operator invocation only. Reuse this specific D1 database and secret set on updates.
  console.log('将部署至 Cloudflare Workers：'+name+'，数据库：'+database)
  const settings=JSON.parse(readFileSync(config,'utf8'))
  assert.equal(settings.name,name)
  if (!settings.d1_databases?.length) {
    run('d1','create',database,'--binding','DB','--update-config')
  }
  const db=JSON.parse(readFileSync(config,'utf8')).d1_databases?.[0]
  assert.ok(db?.binding==='DB' && db.database_name===database && db.database_id,'D1 绑定未完成，请检查 wrangler.json')
  configure(db.database_id)
  run('d1','execute','DB','--remote','--file',schema,'--yes')
  run('deploy','--secrets-file',keys)
  console.log('请在本机配置中读取 ADMIN_TOKEN，并备份配置目录。',keys)
}
