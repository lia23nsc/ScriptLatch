// The optional CLI never runs in the user's project, global npm install, or Cloudflare session.
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,writeFileSync,rmSync} from 'node:fs'
import {dirname,join,delimiter,resolve} from 'node:path'
import {promisify} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import {isolatedEnv} from './community-cloud.mjs'

const execute=promisify(execFile)
const npmUrl='https://registry.npmjs.org/npm/-/npm-11.19.0.tgz'
const npmSHA512='SDd/hHg3KqHE5Ht2NHWxNYNtqCQ2pXAPLl6OtQhPyED5PHsRfrOtO199MZTIG2cQoQ1ZRI9t28shrD+2cr3AAw=='
export function netlifyEnv(home) {
  const env=isolatedEnv(home)
  // Noninteractive CLI profile lives only in the short-lived session. Never touch global keychain entries.
  return {...env,PATH:dirname(process.execPath)+delimiter+env.PATH,NETLIFY_USE_LEGACY_AUTH_STORAGE:'1',
    NETLIFY_CLI_HOME:home,NETLIFY_TELEMETRY_DISABLED:'1',NETLIFY_DISABLE_UPDATE_NOTIFIER:'1',
    NPM_CONFIG_USERCONFIG:join(home,'npmrc'),NPM_CONFIG_GLOBALCONFIG:join(home,'global-npmrc'),
    NPM_CONFIG_CACHE:join(home,'npm-cache'),NPM_CONFIG_PREFIX:join(home,'npm-prefix')}
}
export async function installCLI(data,home,signal,manifest=SL_NL_PACKAGE,lock=SL_NL_LOCK) {
  const env=netlifyEnv(home)
  const base=join(data,'Tools')
  const version=JSON.parse(manifest).dependencies['netlify-cli']
  const target=join(base,'netlify-'+createHash('sha256').update(lock).digest('hex').slice(0,16))
  const bin=join('node_modules','netlify-cli','bin','run.js')
  const cli=join(target,bin)
  if(existsSync(cli)) return cli
  const entries=JSON.parse(lock).packages
  if(entries['node_modules/netlify-cli'].version!==version ||
     Object.entries(entries).some(([k,v])=>k && (!v.resolved?.startsWith('https://registry.npmjs.org/') || !v.integrity)))
    throw Error('toolkit')
  mkdirSync(base,{recursive:true})
  const dir=mkdtempSync(join(base,'netlify-new-'))
  const archive=join(home,'npm.tgz')
  try {
    const response=await fetch(npmUrl,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(90000)])})
    if(!response.ok) throw Error('toolkit')
    const bytes=Buffer.from(await response.arrayBuffer())
    if(createHash('sha512').update(bytes).digest('base64')!==npmSHA512) throw Error('toolkit')
    writeFileSync(archive,bytes,{flag:'wx'})
    const options={windowsHide:true,signal,env,cwd:home,timeout:60000}
    await execute(join(env.SystemRoot,'System32','tar.exe'),['-xzf',archive],options)
    writeFileSync(join(dir,'package.json'),manifest)
    writeFileSync(join(dir,'package-lock.json'),lock)
    await execute(process.execPath,[join(home,'package','bin','npm-cli.js'),'ci','--ignore-scripts',
      '--no-audit','--no-fund','--registry=https://registry.npmjs.org','--fetch-retries=2','--fetch-retry-mintimeout=1500'],
      {...options,cwd:dir,timeout:900000})
    const test=await execute(process.execPath,[join(dir,bin),'--version'],options)
    if(!test.stdout.startsWith('netlify-cli/'+version+' ')) throw Error('toolkit')
    try {renameSync(dir,target)} catch(err) {if(!existsSync(cli)) throw err}
    return cli
  } finally {
    if(existsSync(dir) && dirname(dir)===resolve(base)) rmSync(dir,{recursive:true,force:true,maxRetries:3})
  }
}

export function netlify(cli,home,signal) {
  return async(args,cwd=home)=>{
    const {stdout}=await execute(process.execPath,[cli,...args,'--json'],{cwd,env:netlifyEnv(home),
      windowsHide:true,signal,timeout:300000,maxBuffer:8*1024*1024})
    // sites:list emits no JSON at all when the account has no projects.
    if(!stdout.trim() && args[0]==='sites:list') return []
    return JSON.parse(stdout)
  }
}

export function loginURL(ticket) {
  const id=ticket?.ticket_id
  const url=new URL(ticket.url)
  if(typeof id!=='string' || !/^[a-zA-Z0-9_-]{6,128}$/.test(id) || url.origin!=='https://app.netlify.com' ||
    url.pathname!=='/authorize' || url.username || url.password || url.hash ||
    url.searchParams.get('response_type')!=='ticket' || url.searchParams.get('ticket')!==id)
    throw Error('netlifyLogin')
  // Only approved parameters leave the helper.
  return 'https://app.netlify.com/authorize?response_type=ticket&ticket='+id+'&utm_source=cli&utm_campaign=integrations'
}

export async function authorizeNetlify(run,open,signal,pause=2500) {
  const ticket=await run(['login','--request','ScriptLatch Community - deploy a customer activation gateway'])
  open(loginURL(ticket))
  const until=Date.now()+10*60*1000
  while(Date.now()<until) {
    await wait(pause,undefined,{signal})
    const result=await run(['login','--check',ticket.ticket_id])
    if(result.status==='authorized') return
    if(result.status!=='pending') break
  }
  throw Error('netlifyLogin')
}
