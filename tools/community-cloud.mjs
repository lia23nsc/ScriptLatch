import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {workerProject} from './cloud-core.mjs'

const accountPattern=/^[a-f0-9]{32}$/
const workerPattern=/^scriptlatch-[a-f0-9]{12}$/
export const scopes=['account:read','user:read','workers:write','workers_scripts:write','d1:write']

// Never inherit another Wrangler login, profile, project config or API credentials.
// This session is only for one authorization flow. The browser runs in the operator's normal desktop.
export function isolatedEnv(home,source=process.env) {
  const env={HOME:home,USERPROFILE:home,LOCALAPPDATA:home,APPDATA:home,XDG_CONFIG_HOME:home,
    TEMP:home,TMP:home,CLOUDFLARE_AUTH_USE_KEYRING:'false',WRANGLER_SEND_METRICS:'false',
    WRANGLER_SEND_ERROR_REPORTS:'false',WRANGLER_HIDE_BANNER:'true',WRANGLER_LOG_PATH:join(home,'cli.log'),
    NO_COLOR:'1',DO_NOT_TRACK:'1',WRANGLER_NO_UPDATE_NOTIFIER:'1'}
  for(const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS',
    'HTTP_PROXY','HTTPS_PROXY','NO_PROXY','ALL_PROXY']) if(source[key]) env[key]=source[key]
  env.PATH=join(source.SystemRoot||'C:\\Windows','System32')
  return env
}

export function signInUrl(line) {
  const link=line.match(/https:\/\/dash\.cloudflare\.com\/oauth2\/auth\?[^\s\x1b]+/)?.[0]
  if(!link) return
  const url=new URL(link)
  if(url.origin==='https://dash.cloudflare.com' && url.pathname==='/oauth2/auth' &&
    url.searchParams.get('redirect_uri')==='http://localhost:8976/oauth/callback' &&
    url.searchParams.get('state') && !url.hash) return url.href
}

export function wrangler(cli,home,signal,openBrowser) {
  return (args,{account,config,output}={})=>new Promise((resolve,reject)=>{
    const env=isolatedEnv(home)
    if(account) env.CLOUDFLARE_ACCOUNT_ID=account
    if(output) env.WRANGLER_OUTPUT_FILE_PATH=output
    const command=config?[...args,'--config',config]:args
    const child=spawn(process.execPath,['--no-warnings',cli,...command],{
      cwd:home,env,signal,windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:300000})
    let text='',errors='',opened=false
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      text=(text+chunk).slice(-1024*1024)
      if(args[0]==='login' && !opened) {
        // Wait for a complete line, since the OAuth URL may span pipe chunks.
        const url=signInUrl(text.slice(0,text.lastIndexOf('\n')+1))
        if(url) {opened=true;openBrowser(url)}
      }
    })
    child.stderr.setEncoding('utf8').on('data',chunk=>{errors=(errors+chunk).slice(-8192)})
    child.on('error',()=>reject(Error('cli')))
    child.on('close',code=>{
      if(code===0) return resolve(text)
      const message=errors+'\n'+text
      if(/register a workers\.dev|workers\.dev subdomain/i.test(message)) return reject(Error('subdomain'))
      if(/quota|maximum number|rate limit|exceeded.*limit/i.test(message)) return reject(Error('limit'))
      if(/EADDRINUSE/i.test(message)) return reject(Error('port'))
      reject(Error('cli'))
    })
  })
}

export function accountPlans(result,base) {
  if(result?.loggedIn!==true || !Array.isArray(result.accounts)) throw Error('identity')
  const plans=[]
  for(const entry of result.accounts) {
    const id=entry?.id
    if(typeof id!=='string' || !accountPattern.test(id)) continue
    const root=join(base,id)
    const config=join(root,'wrangler.json')
    let name='scriptlatch-'+randomBytes(6).toString('hex')
    const existing=existsSync(config)
    if(existing) {
      const settings=JSON.parse(readFileSync(config,'utf8'))
      if(settings.account_id!==id || typeof settings.name!=='string' || !workerPattern.test(settings.name)) throw Error('config')
      name=settings.name
    }
    plans.push({id,label:String(entry.name||'Cloudflare').slice(0,128),name,existing})
  }
  if(!plans.length) throw Error('identity')
  return plans
}

export function deploymentOrigin(name,log) {
  if(!workerPattern.test(name)) throw Error('address')
  for(const line of log.trim().split(/\r?\n/).reverse()) {
    const report=JSON.parse(line)
    if(report.type!=='deploy' || report.worker_name!==name || !Array.isArray(report.targets)) continue
    for(const candidate of report.targets) {
      if(typeof candidate!=='string') continue
      const value=/^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(candidate)?'https://'+candidate:candidate
      if(!URL.canParse(value)) continue
      const site=new URL(value)
      if(site.protocol!=='https:'||site.username||site.password||site.port||site.pathname!=='/'||site.search||site.hash) continue
      if(site.hostname.startsWith(name+'.') && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(site.hostname)
        && (value===site.origin || value===site.origin+'/')) return site.origin
    }
  }
  throw Error('address')
}

export async function deployAccount({base,dist,home,plans,id,run,stage}) {
  const plan=plans.find(item=>item.id===id)
  if(!plan || !accountPattern.test(id) || !workerPattern.test(plan.name)) throw Error('identity')
  const root=join(base,id)
  const project=workerProject(root,plan.name,dist)
  const output=join(home,'deploy.jsonl')
  stage('config')
  if(existsSync(join(root,'gateway-pending.json'))) throw Error('recovery')
  mkdirSync(base,{recursive:true})
  if(!plan.existing) {
    mkdirSync(root)
    await project.init({account:id})
  }
  await project.deploy((...args)=>run(args,{account:id,config:project.config,
    output:args[0]==='deploy'?output:undefined}),id,stage)
  stage('address')
  const report=readFileSync(output,'utf8')
  const origin=deploymentOrigin(plan.name,report)
  const deployed=report.trim().split(/\r?\n/).reverse().map(line=>JSON.parse(line))
    .find(row=>row.type==='deploy' && row.worker_name===plan.name)
  // Only manage versions published by this installation. Never guess a previous live version.
  writeFileSync(join(root,'version.txt'),(deployed?.version_id??'')+'\n')
  writeFileSync(join(root,'origin.txt'),origin+'\n')
  return origin
}
