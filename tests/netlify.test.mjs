import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {workspace} from './support.mjs'
import worker from '../server/worker.mjs'
import {workerProject} from '../tools/cloud-core.mjs'
import {gatewayTemplates,gatewaySource} from '../tools/gateway.mjs'
import {loginURL,authorizeNetlify,netlifyEnv} from '../tools/netlify-cli.mjs'
import {gatewayPlans,publishGateway,netlifyOrigin,probeGateway} from '../tools/netlify-gateway.mjs'
import {gatewaySession} from '../tools/gateway-session.mjs'
import {managedWorker,switchGateway,previewPackage} from '../tools/gateway-switch.mjs'

const templates=gatewayTemplates()
const read=path=>readFileSync(path,'utf8')
const json=path=>JSON.parse(read(path))
const dist=resolve('dist')
const account='a'.repeat(32),name='scriptlatch-0123456789ab'
const issuer='https://'+name+'.fixture.workers.dev'
const teams=[{slug:'example',type_name:'Free'}]
const empty={name:'customer-check',account_slug:teams[0].slug,id:randomUUID(),published_deploy:null}
const live={...empty,id:randomUUID(),name:'scriptlatch-existing',published_deploy:{id:randomUUID()}}
const origin='https://'+empty.name+'.netlify.app'
const ticket={ticket_id:'testTicket',url:'https://app.netlify.com/authorize?response_type=ticket&ticket=testTicket'}
const signal=new AbortController().signal

test('Netlify ticket stays in an isolated profile, the browser receives only the expected login URL',async()=>{
  const dir=workspace('netlify-auth'),env=netlifyEnv(dir)
  for(const key of ['HOME','USERPROFILE','LOCALAPPDATA','APPDATA','NETLIFY_CLI_HOME']) assert.equal(env[key],dir)
  for(const key of ['NETLIFY_AUTH_TOKEN','NETLIFY_SITE_ID','NODE_OPTIONS','CLOUDFLARE_API_TOKEN','NPM_TOKEN'])
    assert.equal(env[key],undefined)
  assert.equal(env.NETLIFY_USE_LEGACY_AUTH_STORAGE,'1')
  const observed=[]
  const output=[ticket,{status:'pending'},{status:'authorized'}]
  await authorizeNetlify(async args=>{observed.push(args.slice(0,2));return output.shift()},
    link=>assert.equal(link,ticket.url+'&utm_source=cli&utm_campaign=integrations'),signal,1)
  assert.deepEqual(observed,[['login','--request'],['login','--check'],['login','--check']])
  for(const input of [{url:ticket.url.replace('testTicket','undefined')},{...ticket,ticket_id:'wrongTicket'},
    {...ticket,url:ticket.url.replace('.com/','.com.other.example/')},{...ticket,url:ticket.url+'#extra'}])
    assert.throws(()=>loginURL(input),/netlifyLogin/)
  await assert.rejects(authorizeNetlify(async args=>args[1]==='--request'?ticket:{status:'denied'},()=>{},signal,1),/netlifyLogin/)
})

test('Choose a team explicitly, allow only a free-standing empty site or read-only reuse',async()=>{
  const plans=gatewayPlans(teams,[empty,live,{...live,name:'other'},{...empty,account_slug:'elsewhere'},
    {...empty,build_settings:{repo_url:'https://example.org'}},{...empty,custom_domain:'example.org'}])
  assert.deepEqual(plans.map(p=>p.kind),['new','empty','reuse'])
  assert.throws(()=>gatewayPlans([],[]),/netlifySites/)
  const parent=workspace('netlify-plans'),args={plans,issuer,templates,parent,stage:()=>{}}
  await assert.rejects(publishGateway({...args,id:'n9',run:assert.fail}),/netlifySites/)
  for(const changed of [{...empty,account_slug:'elsewhere'},{...empty,published_deploy:{}},{...empty,name:'renamed'}]) {
    await assert.rejects(publishGateway({...args,id:'n1',run:async cmd=>{
      assert.deepEqual(cmd,['sites:list']);return [changed]
    }}),/netlifySites/)
  }
  assert.equal(await publishGateway({...args,id:'n2',run:async cmd=>{
    assert.deepEqual(cmd,['sites:list']);return [live]
  }}),'https://'+live.name+'.netlify.app')
  const site={...empty,name:plans[0].name}
  const commands=[]
  const url=await publishGateway({...args,id:'n0',run:async(cmd,dir)=>{
    commands.push(cmd[0])
    if(cmd[0]==='sites:create'){
      assert.deepEqual(cmd,['sites:create','--account-slug','example','--name',site.name,'--disable-linking'])
      return site
    }
    assert.ok(cmd.includes('--prod') && cmd.includes('--no-build') && cmd.includes(site.id))
    assert.deepEqual(readdirSync(dir).sort(),['netlify','netlify.toml','public'])
    assert.deepEqual(readdirSync(join(dir,'public')).sort(),['LICENSE.txt','check.js','edge-source.txt','index.html','mark.svg','site.css'])
    const edge=read(join(dir,'netlify/edge-functions/activation.js'))
    assert.equal(edge,read(join(dir,'public/edge-source.txt')))
    assert.ok(edge.includes(issuer) && !edge.includes('issuer.invalid'))
    return {site_id:site.id,site_name:site.name,deploy_id:randomUUID(),url:'https://'+site.name+'.netlify.app'}
  }})
  assert.deepEqual(commands,['sites:create','deploy'])
  assert.equal(url,'https://'+site.name+'.netlify.app')
  await assert.rejects(publishGateway({...args,id:'n1',run:async cmd=>cmd[0]==='sites:list'?[empty]:
    {site_id:empty.id,site_name:empty.name,deploy_id:randomUUID(),url:'https://other.netlify.app'}}),/netlifyDeploy/)
})

test('Anonymous probes verify visibility, matching upstream source and all three customer endpoints',async()=>{
  assert.equal(netlifyOrigin(origin+'/'),origin)
  for(const bad of [origin+'/api',origin+'?x=1',origin+'.example',origin.replace('https:','http:'),
    origin.replace('customer','preview--customer'),issuer,undefined]) assert.throws(()=>netlifyOrigin(bad))
  const source=gatewaySource(issuer,templates)
  const page='ScriptLatch data-worker="ready"'
  const paths=[]
  const request=async(url,options)=>{
    const u=new URL(url)
    paths.push(u.pathname)
    assert.equal(u.origin,origin)
    assert.equal(options.redirect,'manual')
    assert.equal(options.credentials,'omit')
    assert.ok(!new Headers(options.headers).has('authorization'))
    if(u.pathname==='/') return new Response(page)
    if(u.pathname==='/edge-source.txt') return new Response(source)
    assert.equal(options.body,'{}')
    return Response.json({error:'设备验证失败，请检查系统时间'},{status:403})
  }
  await probeGateway({origin,issuer,templates,request})
  assert.deepEqual(paths,['/','/edge-source.txt','/api/client/claim','/api/client/finish','/api/client/reinstall'])
  for(const [status,body,error] of [[302,'',/visibility/],[401,'',/visibility/],[200,'login',/visibility/],
      [429,'',/limit/],[200,page.replace('ready','unavailable'),/upstream/],[200,page,/gatewayMismatch/]]){
    await assert.rejects(probeGateway({origin,issuer,templates,request:async()=>new Response(body,{status})}),error)
  }
  await assert.rejects(probeGateway({origin,request:async url=>url.endsWith('/')?new Response(page):
    Response.json({error:'unrelated'},{status:403})}),/interfaces/)
})

test('Visibility retry does not re-publish, self-hosting stays manual and address checks need no CLI login',async()=>{
  const home=workspace('netlify-manual'),base=join(home,'Deployments')
  const notices=[],steps=[],calls=[]
  const input=[JSON.stringify({issuer:'https://issuer.example'}),'n1','retry']
  const run=async args=>{
    calls.push(args[0])
    if(args[0]==='teams:list') return teams
    if(args[0]==='sites:list') return [empty]
    if(args[0]==='deploy') return {site_id:empty.id,site_name:empty.name,deploy_id:randomUUID(),url:origin}
    assert.fail('unexpected CLI command')
  }
  let probes=0
  const options={home,base,dist,signal,templates,send:n=>notices.push(n),stage:p=>steps.push(p),next:async()=>input.shift(),
    install:async()=>{},client:()=>run,authorize:async()=>{},check:async options=>{
      assert.equal(options.origin,origin)
      if(!probes++) throw Error('visibility')
      return 35
    }}
  await gatewaySession(options)
  assert.deepEqual(calls,['teams:list','sites:list','sites:list','deploy'])
  assert.deepEqual(notices.map(n=>n.kind),['sites','retry','ready'])
  assert.equal(notices[1].phase,'visibility')
  assert.equal(notices[2].phase,'manual')
  assert.equal(probes,2)
  assert.ok(!existsSync(base))
  input.push(JSON.stringify({check:origin}))
  await gatewaySession({...options,install:assert.fail,authorize:assert.fail})
  assert.deepEqual(notices.at(-1),{kind:'ready',phase:'checked',origin,elapsed:35})
  assert.equal(steps.filter(p=>p==='toolkit').length,1)
})

async function fixture(previous) {
  const base=workspace('netlify-worker'),home=workspace('netlify-switch')
  const project=workerProject(join(base,account),name,dist)
  await project.init({local:true,account})
  if(previous) {
    const config=json(project.config)
    config.vars={ACTIVATION_ORIGIN:previous}
    writeFileSync(project.config,JSON.stringify(config))
  }
  project.prepare(account)
  const version=randomUUID(),candidate=randomUUID()
  writeFileSync(join(project.root,'origin.txt'),issuer+'\n')
  writeFileSync(join(project.root,'version.txt'),version+'\n')
  const owner=managedWorker(base,issuer,dist)
  assert.equal(owner.version,version)
  const active={id:version},routed=[],phases=[]
  const run=async(args,options)=>{
    assert.equal(options.account,account)
    assert.equal(options.config,join(home,'wrangler.json'))
    const config=json(options.config)
    assert.equal(config.d1_databases[0].database_id,owner.db)
    assert.deepEqual(config.vars,{ACTIVATION_ORIGIN:origin,VERIFIED_ACTIVATION_ROUTE:issuer+'|'+origin})
    assert.ok(!existsSync(join(home,'secrets.json')))
    if(args[0]==='deployments'){
      assert.deepEqual(args,['deployments','status','--json'])
      return JSON.stringify({versions:[{version_id:active.id,percentage:100}]})
    }
    if(args[1]==='upload'){
      assert.ok(existsSync(join(home,'public/launcher.bin')))
      writeFileSync(options.output,JSON.stringify({type:'version-upload',worker_name:name,version_id:candidate}))
      return
    }
    assert.equal(args[1],'deploy')
    assert.ok(args.includes('--yes'))
    active.id=args[2].split('@')[0]
    routed.push(active.id)
  }
  const preview=(owner,dist,expected,direct)=>previewPackage(owner,dist,expected,direct,(url,options)=>{
    assert.equal(url,issuer+'/api/admin/build')
    assert.equal(options.redirect,'error')
    assert.deepEqual(JSON.parse(options.body),{preview:true})
    const env=json(project.keys)
    Object.assign(env,json(active.id===candidate?join(home,'wrangler.json'):project.config).vars)
    // No D1 binding. The test fails if package verification attempts to write any business data.
    return worker.fetch(new Request(url,options),env)
  })
  const params={owner,dist,home,origin,run,stage:p=>phases.push(p),preview,delay:1,recheck:async()=>phases.push('probe')}
  return {params,base,active,routed,phases,project,version,candidate}
}

test('Managed switch verifies two real in-memory packages, then commits only the selected gateway',async()=>{
  const {params,active,base,routed,project,version,candidate,phases}=await fixture()
  const keys=read(project.keys)
  assert.equal(managedWorker(base,'https://unknown.example',dist),undefined)
  assert.equal(await params.preview(params.owner,dist,issuer),issuer)
  await assert.rejects(params.preview(params.owner,dist,origin),/preview/)
  await assert.rejects(previewPackage({...params.owner,issuer:origin},dist,origin,undefined,assert.fail),/preview/)
  await switchGateway(params)
  assert.deepEqual(routed,[candidate])
  assert.equal(phases.filter(p=>p==='probe').length,2)
  assert.equal(active.id,candidate)
  assert.ok(!existsSync(params.owner.pending))
  assert.equal(read(project.keys),keys)
  assert.equal(json(project.config).vars.ACTIVATION_ORIGIN,origin)
  assert.equal(managedWorker(base,issuer,dist).version,candidate)
  assert.notEqual(version,candidate)
  writeFileSync(project.script,'different build')
  assert.equal(managedWorker(base,issuer,dist),undefined)
})

test('Rechecking a legacy gateway upgrades its single route only after verification',async()=>{
  const {params,base,project,routed,candidate}=await fixture(origin)
  assert.equal(params.owner.binding,undefined)
  assert.equal(await params.preview(params.owner,dist,origin),origin)
  await switchGateway(params)
  assert.deepEqual(routed,[candidate])
  await assert.rejects(params.preview(params.owner,dist,origin),/preview/)
  const owner=managedWorker(base,issuer,dist)
  assert.equal(owner.binding,issuer+'|'+origin)
  project.prepare(account)
  assert.equal(json(project.config).vars.VERIFIED_ACTIVATION_ROUTE,owner.binding)
  const home=workspace('recheck')
  const run=async(args,options)=>{
    assert.equal(options.config,join(home,'wrangler.json'))
    assert.deepEqual(args,['deployments','status','--json'])
    return JSON.stringify({versions:[{version_id:candidate,percentage:100}]})
  }
  await switchGateway({...params,owner,home,run})
  assert.deepEqual(routed,[candidate])
})

test('A site becoming private during upload blocks the switch and one failing after activation triggers rollback',async()=>{
  for(const failAt of [1,2]) {
    const {params,version,active,routed,project}=await fixture()
    let tries=0
    const recheck=async()=>{if(++tries===failAt) throw Error('visibility')}
    await assert.rejects(switchGateway({...params,recheck}),failAt===1?/visibility/:/restored/)
    assert.equal(active.id,version)
    assert.equal(routed.length,failAt===1?0:2)
    assert.equal(json(project.config).vars,undefined)
    assert.ok(!existsSync(params.owner.pending))
  }
})

test('Wrong live version stops before upload, failed verification restores previous version, never overrides another deployment',async()=>{
  const first=await fixture()
  first.active.id=randomUUID()
  await assert.rejects(switchGateway(first.params),/version/)
  assert.deepEqual(first.routed,[])
  assert.ok(!existsSync(first.params.owner.pending))
  for(const race of [false,true]){
    const {params,active,project,version,candidate,routed,phases}=await fixture()
    const before=read(project.config),elsewhere=randomUUID()
    const preview=async(owner,dist,expected)=>{
      if(expected===origin){
        if(race) active.id=elsewhere
        throw Error('wrong address')
      }
    }
    await assert.rejects(switchGateway({...params,preview}),race?/recovery/:/restored/)
    assert.equal(read(project.config),before)
    assert.equal(read(params.owner.versionFile).trim(),version)
    assert.equal(phases.at(-1),'rollback')
    assert.deepEqual(routed,race?[candidate]:[candidate,version])
    assert.equal(active.id,race?elsewhere:version)
    assert.equal(existsSync(params.owner.pending),race)
    if(race) await assert.rejects(switchGateway(params),/recovery/)
  }
})
