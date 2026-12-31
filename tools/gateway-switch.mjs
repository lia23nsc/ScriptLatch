import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {workerProject,staticFiles} from './cloud-core.mjs'
import {netlifyOrigin} from './netlify-gateway.mjs'
import {pack} from '../web/pack.mjs'

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const read=path=>readFileSync(path,'utf8')
function replace(path,content) {
  const tmp=path+'.'+randomUUID()+'.tmp'
  writeFileSync(tmp,content,{flag:'wx',mode:0o600})
  renameSync(tmp,path)
}

// Automatic updates are limited to an exact local Community deployment. No token
// from a typed URL, an older CLI project, or a custom domain is ever imported.
export function managedWorker(base,issuer,dist) {
  if(!existsSync(base) || !/^https:\/\/scriptlatch-[0-9a-f]{12}\.[a-z0-9-]+\.workers\.dev$/.test(issuer)) return
  const matches=[]
  for(const row of readdirSync(base,{withFileTypes:true})) {
    if(!row.isDirectory() || !/^[a-f0-9]{32}$/.test(row.name)) continue
    const root=join(base,row.name)
    const versionFile=join(root,'version.txt')
    const pending=join(root,'gateway-pending.json')
    try {
      if(read(join(root,'origin.txt')).trim()!==issuer) continue
      const version=read(versionFile).trim()
      const name=new URL(issuer).hostname.split('.')[0]
      const project=workerProject(root,name,dist)
      const config=JSON.parse(read(project.config))
      const db=config.d1_databases[0].database_id
      const previous=config.vars?.ACTIVATION_ORIGIN
      const binding=config.vars?.VERIFIED_ACTIVATION_ROUTE
      if(!uuid.test(version) || !uuid.test(db) || !existsSync(project.keys) ||
         (binding!==undefined && binding!==issuer+'|'+previous) ||
         !isDeepStrictEqual(config,project.configuration(db,previous,row.name,binding))) continue
      if(!['worker.mjs',...staticFiles.map(file=>join('public',file))].every(file=>
        readFileSync(join(root,file)).equals(readFileSync(join(dist,file))))) continue
      matches.push({project,account:row.name,name,issuer,previous,binding,db,version,versionFile,pending})
    } catch { /* A partial backup is never enough to grant an automatic update. */ }
  }
  if(matches.length===1) return matches[0]
}

// Use the actual admin build response and packer. The test EXE is never saved,
// activated, or registered in D1. Only the verified issuer receives its own admin token.
export async function previewPackage(owner,dist,expected,direct,request=fetch) {
  const {issuer,project,name}=owner
  if(!/^scriptlatch-[a-f0-9]{12}$/.test(name) || !issuer.startsWith('https://'+name+'.') ||
    !/^https:\/\/scriptlatch-[a-f0-9]{12}\.[a-z0-9-]+\.workers\.dev$/.test(issuer)) throw Error('preview')
  const keys=JSON.parse(read(project.keys))
  if(typeof keys.ADMIN_TOKEN!=='string'||keys.ADMIN_TOKEN.length<32) throw Error('preview')
  const r=await request(issuer+'/api/admin/build',{method:'POST',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+keys.ADMIN_TOKEN},
    body:'{"preview":true}',signal:AbortSignal.timeout(12000)})
  if(r.status!==200) throw Error('preview')
  const registration=await r.json()
  const pub=JSON.parse(keys.SIGNING_JWK)
  if(registration.preview!==true || registration.publicKey?.x!==pub.x || registration.publicKey?.y!==pub.y ||
    (registration.activationOrigin??issuer)!==expected) throw Error('preview')
  const launcher=readFileSync(join(dist,'public','launcher.bin'))
  const exe=await pack({launcher,server:issuer,entry:'check.cmd',register:async()=>registration,
    files:[{path:'check.cmd',action:'encrypt',file:new Blob(['@exit /b 0\r\n'])}]})
  const encoded=(await exe.slice(launcher.length,-44).text()).split('.')[0]
  const header=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')).sl
  if(header.server!==expected || header.direct!==direct || header.build!==registration.build) throw Error('preview')
  return header.server
}

export async function switchGateway({owner,dist,home,origin,run,stage,recheck,preview=previewPackage,delay=1600}) {
  const {project,versionFile,pending,issuer,version,account,previous,binding,db,name}=owner
  const site=netlifyOrigin(origin)
  if(existsSync(pending)) throw Error('recovery')
  const prior=read(project.config)
  if(!isDeepStrictEqual(JSON.parse(prior),project.configuration(db,previous,account,binding)) ||
    read(versionFile).trim()!==version) throw Error('version')
  // Restrict Wrangler to a freshly generated configuration, with no local .env, secrets or hooks.
  const config=join(home,'wrangler.json')
  const next=JSON.stringify(project.configuration(db,site,account,issuer+'|'+site),null,2)
  writeFileSync(config,next,{flag:'wx'})
  const output=join(home,'candidate.jsonl')
  const command=(args,log)=>run(args,{account,config,output:log})
  const active=async()=>{
    const rows=JSON.parse(await command(['deployments','status','--json'])).versions
    if(rows?.length!==1 || rows[0].percentage!==100 || !uuid.test(rows[0].version_id)) throw Error('version')
    return rows[0].version_id
  }
  const route=id=>command(['versions','deploy',id+'@100%','--yes'])
  stage('version')
  if(await active()!==version) throw Error('version')
  await preview(owner,dist,previous??issuer,binding?issuer:undefined)
  if(previous===site && binding) {await recheck();return}
  const assets=join(home,'public')
  mkdirSync(assets)
  for(const file of staticFiles) copyFileSync(join(dist,'public',file),join(assets,file))
  copyFileSync(join(dist,'worker.mjs'),join(home,'worker.mjs'))
  await command(['versions','upload'],output)
  const record=read(output).trim().split(/\r?\n/).map(line=>JSON.parse(line))
    .find(row=>row.type==='version-upload' && row.worker_name===name)
  const candidate=record?.version_id
  if(!uuid.test(candidate) || candidate===version) throw Error('version')
  // Approval and asset upload may take minutes. Check again before any traffic moves.
  await recheck()
  stage('version')
  if(await active()!==version) throw Error('version')
  writeFileSync(pending,JSON.stringify({previousVersion:version,candidate,previous:previous??issuer,site}),{flag:'wx'})
  let touched=false
  try {
    stage('switch')
    await route(candidate)
    if(await active()!==candidate) throw Error('version')
    stage('preview')
    for(let i=0;;i++) {
      try {await preview(owner,dist,site,issuer);break}
      catch {if(i>=3) throw Error('preview');await wait(delay)}
    }
    await recheck()
    if(await active()!==candidate || read(project.config)!==prior || read(versionFile).trim()!==version)
      throw Error('version')
    touched=true
    replace(project.config,next)
    replace(versionFile,candidate+'\n')
    unlinkSync(pending)
  } catch {
    stage('rollback')
    try {
      const current=await active()
      if(current===candidate) await route(version)
      // Never roll back a third party's intervening release.
      if(await active()!==version) throw Error('version')
      if(touched) {replace(project.config,prior);replace(versionFile,version+'\n')}
      unlinkSync(pending)
    } catch {throw Error('recovery')}
    throw Error('restored')
  }
}
