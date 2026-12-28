import {existsSync,mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {activationOrigin} from '../server/activation.mjs'
import {wrangler,scopes} from './community-cloud.mjs'
import {installCLI,netlify,authorizeNetlify} from './netlify-cli.mjs'
import {gatewayPlans,netlifyOrigin,probeGateway,publishGateway} from './netlify-gateway.mjs'
import {managedWorker,switchGateway} from './gateway-switch.mjs'

const problems=['visibility','interfaces','upstream','gatewayMismatch','limit','gatewayOffline']
export async function gatewaySession({home,base,dist,cli,data,signal,send,stage,next,templates,
  install=installCLI,client=netlify,authorize=authorizeNetlify,check=probeGateway}) {
  let phase='gatewayAddress'
  const step=value=>{phase=value;stage(value)}
  try {
    const options=JSON.parse(await next())
    if(options.check) {
      const origin=netlifyOrigin(options.check)
      step('gatewayOffline')
      const elapsed=await check({origin,signal})
      return send({kind:'ready',phase:'checked',origin,elapsed})
    }
    const issuer=activationOrigin(options.issuer)
    if(!issuer || new URL(issuer).hostname.endsWith('.netlify.app')) throw Error('gatewayAddress')
    step('toolkit')
    const profile=mkdtempSync(join(home,'netlify-'))
    const tool=await install(data,profile,signal)
    const run=client(tool,profile,signal)
    step('netlifyLogin')
    await authorize(run,url=>send({kind:'browser',url}),signal)
    step('netlifySites')
    const plans=gatewayPlans(await run(['teams:list']),await run(['sites:list']))
    send({kind:'sites',sites:plans.map(({id,kind,label,name})=>({id,kind,label,name}))})
    const id=await next()
    const origin=await publishGateway({run,plans,id,parent:home,issuer,templates,stage:step})
    // Visibility may need a console change. Retrying here never publishes a second time.
    async function verify() {
      for(;;) {
        step('gatewayOffline')
        try {return await check({origin,issuer,templates,signal})}
        catch(err) {
          if(signal.aborted) throw err
          send({kind:'retry',origin,phase:problems.includes(err.message)?err.message:'gatewayOffline'})
          if(await next()!=='retry') throw Error('gatewayOffline')
        }
      }
    }
    const elapsed=await verify()
    const owner=managedWorker(base,issuer,dist)
    if(!owner) return send({kind:'ready',phase:'manual',origin,elapsed})
    if(existsSync(owner.pending)) throw Error('recovery')
    send({kind:'verified',origin,elapsed})
    if(await next()!=='switch') return
    step('login')
    const cf=mkdtempSync(join(home,'cloudflare-'))
    const worker=wrangler(cli,cf,signal,url=>send({kind:'browser',url}))
    await worker(['login','--browser=false','--scopes',...scopes])
    try {
      step('identity')
      const result=JSON.parse(await worker(['whoami','--json']))
      if(!result.loggedIn || !result.accounts?.some(a=>a.id===owner.account)) throw Error('identity')
      step('version')
      await switchGateway({owner,origin,dist,home:cf,run:worker,stage:step,
        recheck:async()=>{
          step('gatewayOffline')
          await check({origin,issuer,templates,signal})
        }})
      send({kind:'ready',phase:'switched',origin,elapsed})
    } finally {
      await wrangler(cli,cf,AbortSignal.timeout(10000),()=>{})(['logout']).catch(()=>{})
    }
  } catch(err) {
    const known=[...problems,'gatewayAddress','netlifyLogin','netlifySites','netlifyDeploy',
      'identity','version','preview','recovery','restored','port']
    if(!signal.aborted) send({kind:'error',phase:known.includes(err.message)?err.message:phase})
  }
}
