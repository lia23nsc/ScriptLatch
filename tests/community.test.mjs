import assert from 'node:assert/strict'
import {test} from 'node:test'
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {workspace} from './support.mjs'
import {accountPlans,deployAccount,deploymentOrigin,isolatedEnv,signInUrl} from '../tools/community-cloud.mjs'
import {staticFiles,workerProject} from '../tools/cloud-core.mjs'
import {windowsVersion} from '../tools/version.mjs'

test('Windows versions distinguish beta upgrades and place stable builds last',()=>{
  assert.deepEqual(windowsVersion('0.1.0-beta.3'),{msi:'0.1.3',assembly:'0.1.0.3'})
  const releases=['0.1.0-beta.3','0.1.0-beta.4','0.1.0-beta.5','0.1.0-beta.98','0.1.0','0.1.1-beta.1','0.1.1','0.2.0-beta.1']
  const rank=v=>v.split('.').reduce((n,field)=>n*65536+Number(field),0)
  let prev=rank('0.1.0') // the already published beta.2 MSI
  for(const v of releases) {
    const next=rank(windowsVersion(v).msi)
    assert.ok(next>prev,v)
    prev=next
  }
  for(const v of ['0.1.0-beta.0','0.1.0-beta.99','0.1.0-rc.1','1.2.655','256.0.0','0.256.0','0.1.0-beta.03'])
    assert.throws(()=>windowsVersion(v),/Windows/)
})

const id='a'.repeat(32),other='b'.repeat(32)
const identity={loggedIn:true,accounts:[{id,name:'Example'},{id:other,name:'Other'}]}
const read=file=>JSON.parse(readFileSync(file,'utf8'))

test('Community does not reuse a CLI profile, endpoint override or inherited credentials',()=>{
  const home=workspace('oauth')
  const env=isolatedEnv(home,{CLOUDFLARE_API_TOKEN:'unused',CLOUDFLARE_ACCOUNT_ID:other,
    CF_API_KEY:'unused',CLOUDFLARE_API_BASE_URL:'https://invalid.example',WRANGLER_AUTH_URL:'https://invalid.example',
    NODE_OPTIONS:'unused',USERPROFILE:'other',APPDATA:'other',XDG_CONFIG_HOME:'other'})
  for(const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','TEMP','TMP']) assert.equal(env[key],home)
  for(const key of ['CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID','CF_API_KEY','CLOUDFLARE_API_BASE_URL',
    'WRANGLER_AUTH_URL','NODE_OPTIONS']) assert.ok(!(key in env))
  assert.equal(env.CLOUDFLARE_AUTH_USE_KEYRING,'false')
  const url=new URL('https://dash.cloudflare.com/oauth2/auth')
  url.searchParams.set('redirect_uri','http://localhost:8976/oauth/callback')
  url.searchParams.set('state','sample')
  assert.equal(signInUrl('Visit this link to authenticate: '+url+'\n'),url.href)
  for(const invalid of [url.href.replace('.com/','.com.other.invalid/'),url.href.replace('8976','9999'),
      url.href.replace('state=sample','state='),url.href+'#other',url.href.replace('https:','http:')])
    assert.equal(signInUrl(invalid),undefined)
})

test('Worker selection is restricted to the authorized account and a matching workers.dev target',async()=>{
  const base=workspace('accounts')
  assert.throws(()=>accountPlans({accounts:identity.accounts},base),/identity/)
  assert.throws(()=>accountPlans({loggedIn:true,accounts:[null,{id:'../example'}]},base),/identity/)
  const plans=accountPlans(identity,base)
  assert.equal(plans.length,2)
  assert.deepEqual(readdirSync(base),[])
  await assert.rejects(deployAccount({base,plans,id:'c'.repeat(32)}),/identity/)
  const name=plans[0].name,host=name+'.example.workers.dev'
  const report=value=>JSON.stringify({type:'deploy',worker_name:name,targets:[value]})
  for(const target of [host,'https://'+host,'https://'+host+'/']) assert.equal(deploymentOrigin(name,report(target)),'https://'+host)
  for(const target of ['https://'+host+'/app','https://'+host+'?a=1','https://'+host+'.example','http://'+host,
    'https://admin@'+host,'https://other.example.workers.dev','https://'+host+':9443'])
    assert.throws(()=>deploymentOrigin(name,report(target)),/address/)
  assert.throws(()=>deploymentOrigin(name,JSON.stringify({type:'deploy',worker_name:'other',targets:[host]})),/address/)
  mkdirSync(join(base,id))
  writeFileSync(join(base,id,'wrangler.json'),JSON.stringify({account_id:other,name}))
  assert.throws(()=>accountPlans(identity,base),/config/)
})

test('A retry after D1 creation preserves database, service keys and the signed package endpoint',async()=>{
  const base=workspace('deploy'),home=workspace('session'),dist=resolve('dist')
  const plans=accountPlans(identity,base)
  const project=workerProject(join(base,id),plans[0].name,dist)
  const uuid=crypto.randomUUID(),version=crypto.randomUUID()
  const phases=[],calls=[]
  const stage=phase=>phases.push(phase)
  let fail=true
  const run=async(args,{account,config,output})=>{
    assert.equal(account,id)
    assert.equal(config,project.config)
    calls.push(args[0]==='d1'?args[1]:args[0])
    const settings=read(config)
    if(args[1]==='create') {
      assert.deepEqual(args,['d1','create',project.database,'--binding','DB','--update-config'])
      settings.d1_databases=[{database_name:project.database,binding:'DB',database_id:uuid}]
      writeFileSync(config,JSON.stringify(settings))
    } else if(args[1]==='execute') {
      assert.equal(settings.d1_databases[0].database_id,uuid)
      assert.ok(args.includes('--remote') && args.includes('--yes') && args.includes(project.schema))
      if(fail) throw Error('network unavailable')
    } else {
      assert.deepEqual(args,['deploy','--secrets-file',project.keys])
      assert.equal(settings.vars,undefined)
      assert.equal(settings.preview_urls,false)
      assert.equal(settings.assets.directory,'./public')
      writeFileSync(output,JSON.stringify({type:'deploy',worker_name:settings.name,version_id:version,targets:[settings.name+'.example.workers.dev']}))
    }
  }
  await assert.rejects(deployAccount({base,dist,home,plans,id,run,stage}),/network unavailable/)
  const keys=readFileSync(project.keys)
  assert.ok(!existsSync(join(project.root,'origin.txt')) && !existsSync(join(base,other)))
  const next=accountPlans(identity,base)
  assert.deepEqual(next[0],{...plans[0],existing:true})
  fail=false
  const origin=await deployAccount({base,dist,home,plans:next,id,run,stage})
  assert.deepEqual(calls,['create','execute','execute','deploy'])
  assert.deepEqual(phases,['config','database','schema','config','schema','publish','address'])
  assert.equal(origin,'https://'+plans[0].name+'.example.workers.dev')
  assert.equal(readFileSync(join(project.root,'origin.txt'),'utf8').trim(),origin)
  assert.equal(readFileSync(join(project.root,'version.txt'),'utf8').trim(),version)
  writeFileSync(join(project.root,'gateway-pending.json'),'{}')
  await assert.rejects(deployAccount({base,dist,home,plans:next,id,run,stage}),/recovery/)
  assert.deepEqual(calls,['create','execute','execute','deploy'])
  assert.ok(readFileSync(project.keys).equals(keys),'Deployment must not regenerate keys')
  assert.deepEqual(readdirSync(project.destination).sort(),[...staticFiles].sort())
  const secrets=read(project.keys)
  for(const name of staticFiles) {
    const asset=readFileSync(join(project.destination,name))
    for(const secret of Object.values(secrets)) assert.ok(!asset.includes(secret),'Unexpected secret in '+name)
  }
  writeFileSync(join(project.destination,'unexpected.txt'),'not an asset')
  assert.throws(()=>project.prepare(id),/静态目录/)
})

test('Both desktop and CLI updates preserve a previously selected gateway and strip unrelated variables',async()=>{
  for(const account of [undefined,id]){
    const project=workerProject(workspace('configured-deploy'),'isolated-example')
    await project.init({local:true,account})
    const cfg=read(project.config)
    cfg.vars={ACTIVATION_ORIGIN:'https://activate.example/',OTHER:'discard'}
    writeFileSync(project.config,JSON.stringify(cfg))
    project.prepare(account)
    assert.deepEqual(read(project.config).vars,{ACTIVATION_ORIGIN:'https://activate.example'})
    await assert.rejects(project.init(),/已有配置/)
  }
})
