// Shared by the maintainer CLI and the Community wizard. Only public/ becomes Worker assets.
import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {newSecrets} from '../server/keys.mjs'
import {activationOrigin,verifiedDirect} from '../server/activation.mjs'

export const staticFiles=['index.html','app.js','style.css','mark.svg','launcher.bin','LICENSE.txt','THIRD_PARTY.txt']
export const validName=name=>typeof name==='string' && /^[a-z][a-z0-9-]{1,46}[a-z0-9]$/.test(name)
const json=file=>JSON.parse(readFileSync(file,'utf8'))

export function workerProject(root,name,dist=resolve('dist')) {
  assert.ok(validName(name),'无效的 Worker 名称')
  const config=join(root,'wrangler.json'), keys=join(root,'secrets.json'), script=join(root,'worker.mjs')
  const schema=join(dist,'schema.sql'),destination=join(root,'public'),database=name+'-licenses'
  function configuration(id,activation,account,route) {
    const settings={name,main:'worker.mjs',compatibility_date:'2026-09-01',workers_dev:true,preview_urls:false,
      assets:{directory:'./public',binding:'ASSETS',run_worker_first:true},
      d1_databases:id?[{binding:'DB',database_name:database,database_id:id}]:[]}
    if(activation) {
      const gateway=activationOrigin(activation)
      settings.vars={ACTIVATION_ORIGIN:gateway}
      if(verifiedDirect(gateway,route)?.startsWith('https://'+name+'.'))
        settings.vars.VERIFIED_ACTIVATION_ROUTE=route
    }
    if(account) settings.account_id=account
    return settings
  }
  function configure(id,activation,account,route) {
    writeFileSync(config,JSON.stringify(configuration(id,activation,account,route),null,2))
  }
  async function init({local=false,account}={}) {
    mkdirSync(root,{recursive:true})
    if(existsSync(keys)||existsSync(config)) throw Error('已有配置。请恢复原有目录，不要覆盖服务密钥。')
    writeFileSync(keys,JSON.stringify(await newSecrets(),null,2),{flag:'wx',mode:0o600})
    configure(local?crypto.randomUUID():null,undefined,account)
  }
  function prepare(account) {
    if(!existsSync(config)||!existsSync(keys)) throw Error('请先初始化，已有部署请恢复原配置与密钥。')
    const settings=json(config), secrets=json(keys)
    assert.equal(settings.name,name)
    if(account) assert.equal(settings.account_id,account,'部署所属账户不匹配')
    if(!secrets.ADMIN_TOKEN || secrets.ADMIN_TOKEN.length<32 || !secrets.KEY_SECRET || secrets.KEY_SECRET.length<32 ||
      !JSON.parse(secrets.SIGNING_JWK).d || Object.keys(secrets).length!==3) throw Error('服务密钥不完整')
    const db=settings.d1_databases?.[0]
    if(db) validateDatabase(db)
    // Never run custom build commands or upload arbitrary files from the operator's directory.
    configure(db?.database_id,settings.vars?.ACTIVATION_ORIGIN,settings.account_id,settings.vars?.VERIFIED_ACTIVATION_ROUTE)
    mkdirSync(destination,{recursive:true})
    for(const file of staticFiles) copyFileSync(join(dist,'public',file),join(destination,file))
    copyFileSync(join(dist,'worker.mjs'),script)
    assert.deepEqual(readdirSync(destination).sort(),[...staticFiles].sort(),'静态目录中有未识别的文件')
    return secrets
  }
  function validateDatabase(db) {
    if(db?.binding!=='DB'||db.database_name!==database||!/^[\da-f-]{36}$/i.test(db.database_id))
      throw Error('D1 绑定未完成，请检查 wrangler.json')
  }
  async function deploy(run,account,stage=()=>{}) {
    prepare(account)
    const settings=json(config)
    if(!settings.d1_databases.length) {
      stage('database')
      await run('d1','create',database,'--binding','DB','--update-config')
    }
    const db=json(config).d1_databases?.[0]
    validateDatabase(db)
    configure(db.database_id,settings.vars?.ACTIVATION_ORIGIN,settings.account_id,settings.vars?.VERIFIED_ACTIVATION_ROUTE)
    stage('schema')
    await run('d1','execute','DB','--remote','--file',schema,'--yes')
    stage('publish')
    await run('deploy','--secrets-file',keys)
  }
  return {root,config,keys,script,schema,destination,database,init,prepare,deploy,configuration}
}
