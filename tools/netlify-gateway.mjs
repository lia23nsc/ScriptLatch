import {randomBytes} from 'node:crypto'
import {prepareGateway,gatewaySource} from './gateway.mjs'
import {activationOrigin} from '../server/activation.mjs'

const safeName=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const siteID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const validName=name=>typeof name==='string' && safeName.test(name) && !name.includes('--')
export function netlifyOrigin(value) {
  const url=activationOrigin(value)
  const host=url?.match(/^https:\/\/([a-z0-9-]+)\.netlify\.app$/)?.[1]
  if(!validName(host)) throw Error('gatewayAddress')
  return url
}

function siteMode(site) {
  if(!siteID.test(site?.id) || !validName(site.name) || site.custom_domain || site.build_settings?.repo_url ||
      site.git_provider || site.repo || site.domain_aliases?.length) return
  // Never overwrite live content, even if an operator selects the wrong site.
  if(site.published_deploy===null && !site.deploy_id && !site.deploy_url && !site.locked) return 'empty'
  if(site.name.startsWith('scriptlatch-')) return 'reuse'
}

export function gatewayPlans(teams,sites) {
  if(!Array.isArray(teams) || !Array.isArray(sites)) throw Error('netlifySites')
  const options=[]
  for(const team of teams) {
    if(typeof team?.slug!=='string' || !safeName.test(team.slug)) continue
    const label=team.slug+' · '+String(team.type_name||'请核对套餐').replace(/[\x00-\x1f\u202a-\u202e]/g,'').slice(0,28)
    const teamSites=sites.filter(site=>site?.account_slug===team.slug)
    options.push({team:team.slug,kind:'new',name:'scriptlatch-'+randomBytes(6).toString('hex'),label})
    for(const site of teamSites) {
      const kind=siteMode(site)
      if(kind) options.push({team:team.slug,kind,name:site.name,site:site.id,label})
    }
  }
  if(!options.length) throw Error('netlifySites')
  return options.map((p,index)=>({...p,id:'n'+index}))
}

export async function publishGateway({run,plans,id,parent,issuer,templates,stage}) {
  const plan=plans.find(p=>p.id===id)
  if(!plan || !validName(plan.name) || !safeName.test(plan.team)) throw Error('netlifySites')
  const origin=netlifyOrigin('https://'+plan.name+'.netlify.app')
  if(activationOrigin(issuer)===origin) throw Error('gatewayAddress')
  const folder=prepareGateway(parent,issuer,templates)
  let site
  if(plan.kind==='new') {
    stage('netlifyCreate')
    site=await run(['sites:create','--account-slug',plan.team,'--name',plan.name,'--disable-linking'])
  } else {
    site=(await run(['sites:list'])).find(s=>s.id===plan.site)
    if(!site || siteMode(site)!==plan.kind) throw Error('netlifySites')
  }
  if(!siteID.test(site.id) || site.name!==plan.name || site.account_slug!==plan.team ||
    site.custom_domain || site.build_settings?.repo_url) throw Error('netlifySites')
  if(plan.kind==='reuse') return origin
  stage('netlifyDeploy')
  const result=await run(['deploy','--prod','--site',site.id,'--dir','public','--no-build',
    '--message','ScriptLatch customer activation gateway'],folder)
  // deploy_url is a versioned preview. Customers need the permanent production address.
  if(result?.site_id!==site.id || result.site_name!==site.name || !result.deploy_id ||
     netlifyOrigin(result.url)!==origin) throw Error('netlifyDeploy')
  return origin
}

// No cookies, no bearer tokens, no device details and no real codes. Node's direct fetch
// does not opt in to system proxy discovery. A VPN or transparent proxy can still affect routing.
export async function probeGateway({origin,issuer,templates,signal,request=fetch}) {
  const site=netlifyOrigin(origin)
  const start=Date.now()
  async function get(path,post=false) {
    const timer=AbortSignal.timeout(12000)
    const r=await request(site+path,{redirect:'manual',credentials:'omit',cache:'no-store',
      signal:signal?AbortSignal.any([signal,timer]):timer,
      ...(post?{method:'POST',headers:{'content-type':'application/json'},body:'{}'}:{})})
    if(!post && ([401,403].includes(r.status) || (r.status>=300 && r.status<400))) throw Error('visibility')
    if(r.status===429) throw Error('limit')
    if(r.status!==(post?403:200)) throw Error(post?'interfaces':'gatewayOffline')
    let size=0
    const chunks=[]
    for await(const part of r.body) {
      if((size+=part.length)>128*1024) throw Error('gatewayOffline')
      chunks.push(part)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  const page=await get('/')
  if(!page.includes('ScriptLatch') || !page.includes('data-worker=')) throw Error('visibility')
  if(!page.includes('data-worker="ready"')) throw Error('upstream')
  if(issuer) {
    const source=await get('/edge-source.txt')
    if(source.replaceAll('\r\n','\n')!==gatewaySource(issuer,templates).replaceAll('\r\n','\n'))
      throw Error('gatewayMismatch')
  }
  for(const path of ['claim','finish','reinstall']) {
    const body=await get('/api/client/'+path,true)
    let data
    try {data=JSON.parse(body)} catch {throw Error('interfaces')}
    if(data?.error!=='设备验证失败，请检查系统时间') throw Error('interfaces')
  }
  return Date.now()-start
}
