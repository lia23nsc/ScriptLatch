// Only started from native settings. No localhost admin HTTP endpoints.
import {createInterface} from 'node:readline'
import {mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {wrangler,scopes,accountPlans,deployAccount} from './community-cloud.mjs'
import {gatewaySession} from './gateway-session.mjs'

const send=event=>process.stdout.write(JSON.stringify(event)+'\n')
const controller=new AbortController()
const lines=createInterface({input:process.stdin})
const input=lines[Symbol.asyncIterator]()
lines.once('close',()=>controller.abort())
const sessions=join(process.env.SLC_DATA,'Sessions')
const base=join(process.env.SLC_DATA,'Deployments')
mkdirSync(sessions,{recursive:true})
const home=mkdtempSync(join(realpathSync(sessions),'oauth-'))
const cli=join(process.env.SLC_TOOLS,'node_modules','wrangler','wrangler-dist','cli.js')
const run=wrangler(cli,home,controller.signal,url=>send({kind:'browser',url}))
let phase='login',authorized=false
const stage=value=>{phase=value;send({kind:'stage',phase})}
async function cloudflare() {
  stage('login')
  await run(['login','--browser=false','--scopes',...scopes])
  authorized=true
  stage('identity')
  const result=JSON.parse(await run(['whoami','--json']))
  const plans=accountPlans(result,base)
  send({kind:'accounts',plans})
  const {value:id,done}=await input.next()
  if(!done) {
    const origin=await deployAccount({base,dist:import.meta.dirname,home,plans,id,run,stage})
    send({kind:'ready',id,origin})
  }
}
try {
  if(process.argv[2]==='gateway') {
    await gatewaySession({home,base,dist:import.meta.dirname,cli,data:process.env.SLC_DATA,signal:controller.signal,
      send,stage,templates:SL_GATEWAY_FILES,next:async()=>{
        const line=await input.next()
        if(line.done || line.value.length>1024) throw Error('input')
        return line.value
      }})
  } else await cloudflare()
} catch(err) {
  const known=['port','limit','identity','config','address','subdomain','recovery']
  if(!controller.signal.aborted) send({kind:'error',phase:known.includes(err.message)?err.message:phase})
  process.exitCode=1
} finally {
  // Revoke only the session created here. Never run logout against an operator's normal profile.
  if(authorized) {
    const revoke=wrangler(cli,home,AbortSignal.timeout(10000),()=>{})
    await revoke(['logout']).catch(()=>{})
  }
  lines.close()
  process.stdin.unref()
  if(dirname(realpathSync(home))===realpathSync(sessions) && /^oauth-[\w-]+$/.test(basename(home)))
    rmSync(home,{recursive:true,force:true,maxRetries:3})
}
