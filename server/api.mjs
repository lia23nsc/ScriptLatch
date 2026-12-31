import {authorized,b64,codeFor,contentKey,deviceProof,digest,permit,publicKey} from './crypto.mjs'
import {activationOrigin,verifiedDirect} from './activation.mjs'

class Problem extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const requireThat = (condition, message='参数有误', status=400) => {
  if (!condition) throw new Problem(status,message)
}
const id = () => crypto.randomUUID()
const uuid = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(value)
const clean = (text, max, min=0) => {
  requireThat(typeof text === 'string' && text.trim().length >= min && text.length <= max &&
    !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(text), '内容为空、过长或包含控制字符')
  return text.trim()
}
const sql = (env, statement, ...params) => {
  const s = env.DB.prepare(statement)
  return params.length ? s.bind(...params) : s
}

async function makeCode(env) {
  const keyId=id()
  const code=await codeFor(env.KEY_SECRET,keyId)
  return {id:keyId, code, tail:code.slice(-4), hash:await digest(env.KEY_SECRET,code)}
}

async function admin(env, action, input) {
  const now=Date.now()
  if (action === 'state') {
    const limit=100
    const page=Number.isSafeInteger(input.page) && input.page>=0 && input.page<100000 ? input.page : 0
    const filter=clean(input.filter ?? '',60)
    const search='%'+filter.replace(/[\\%_]/g,'\\$&')+'%'
    const where=" WHERE (l.note LIKE ? ESCAPE '\\' OR l.tail LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')"
    const args=filter?[search,search,search]:[]
    const [products,stats,licenses,pending,events]=await env.DB.batch([
      sql(env,'SELECT id,name,mode,created,(SELECT COUNT(*) FROM builds b WHERE b.product=p.id) AS builds FROM products p ORDER BY created DESC'),
      sql(env,'SELECT state,COUNT(*) AS n FROM licenses GROUP BY state'),
      sql(env,'SELECT l.id,l.mode,l.product,l.tail,l.state,l.note,l.created,l.updated,l.exit,l.prior,substr(l.device,1,10) AS device '+
        'FROM licenses l LEFT JOIN products p ON p.id=l.product'+(filter?where:'')+
        ' ORDER BY l.updated DESC,l.rowid DESC LIMIT ? OFFSET ?',...args,limit+1,page*limit),
      sql(env,"SELECT r.id,r.license,r.reason,substr(r.device,1,10) AS device,r.created, "+
        "l.product,l.mode,l.state,l.tail,l.note,substr(l.device,1,10) AS bound "+
        "FROM requests r JOIN licenses l ON l.id=r.license WHERE r.state='pending' ORDER BY r.created LIMIT 200"),
      sql(env,'SELECT e.action,e.at,e.exit,substr(e.device,1,10) AS device,l.tail,l.note,l.product FROM events e JOIN licenses l ON l.id=e.license ORDER BY e.ordinal DESC LIMIT 150')
    ])
    const pendingRows=pending.results.map(({id,license,reason,device,created,...original})=>
      ({id,license,reason,device,created,original}))
    return {products:products.results, stats:Object.fromEntries(stats.results.map(r=>[r.state,r.n])),
      licenses:licenses.results.slice(0,limit),more:licenses.results.length>limit,pending:pendingRows,events:events.results}
  }
  if (action === 'product') {
    const name=clean(input.name,48,1)
    requireThat(['once','offline'].includes(input.mode))
    const product=await sql(env,'INSERT INTO products(id,name,mode,created) VALUES(?,?,?,?) ON CONFLICT(name) DO NOTHING RETURNING id,name,mode',
      id(),name,input.mode,now).first()
    requireThat(product,'这个产品名称已存在，请直接选择已有产品',409)
    return product
  }
  if (action==='build' || action==='issue') {
    // A routing check uses the real package response without registering an activatable build.
    const preview=action==='build' && input.preview===true && !input.product
    const product=preview ? {id:id(),name:'ScriptLatch 连接自检',mode:'once'} :
      input.product ? await sql(env,'SELECT id,name,mode FROM products WHERE id=?',clean(input.product,36)).first() : null
    if (input.product || action==='build') requireThat(product,'未找到产品',404)
    if (action==='build') {
      const origin=activationOrigin(env.ACTIVATION_ORIGIN)
      const build=id()
      if(!preview) await sql(env,'INSERT INTO builds(id,product,created) VALUES(?,?,?)',build,product.id,now).run()
      return {build,product,preview:preview||undefined,activationOrigin:origin,
        directOrigin:verifiedDirect(origin,env.VERIFIED_ACTIVATION_ROUTE),
        publicKey:publicKey(env),key:b64(await contentKey(env.KEY_SECRET,build))}
    }
    const mode=product?.mode ?? input.mode
    requireThat(['once','offline'].includes(mode),'选择授权模式')
    requireThat(Number.isInteger(input.count) && input.count>=1 && input.count<=30,'每批可生成 1 至 30 个授权码')
    const note=clean(input.note ?? '',60)
    const keys=await Promise.all(Array.from({length:input.count},()=>makeCode(env)))
    await env.DB.batch(keys.map(k=>sql(env,
      "INSERT INTO licenses(id,digest,tail,mode,product,state,note,created,updated) VALUES(?,?,?,?,?,'new',?,?,?)",
      k.id,k.hash,k.tail,mode,product?.id ?? null,note,now,now)))
    return {codes:keys.map(k=>k.code)}
  }
  requireThat(uuid(input.id))
  if (action==='code') {
    const row=await sql(env,'SELECT id FROM licenses WHERE id=? AND state IN (?,?,?)',input.id,'new','retry','running').first()
    requireThat(row,'该授权码已失效',409)
    return {code:await codeFor(env.KEY_SECRET,row.id)}
  }
  if (action==='decide') {
    requireThat(typeof input.approve==='boolean')
    if (!input.approve) {
      const rejected=await sql(env,"UPDATE requests SET state='rejected',decided=? WHERE id=? AND state='pending' RETURNING id",now,input.id).first()
      requireThat(rejected,'这份申请已处理，请刷新',409)
      return {approved:false}
    }
    // Only the winning decision's unique replacement ID unlocks the next two writes.
    const k=await makeCode(env)
    const [result]=await env.DB.batch([
      sql(env,"UPDATE requests SET state='approved',decided=?,replacement=? WHERE id=? AND state='pending' RETURNING id",now,k.id,input.id),
      sql(env,"UPDATE licenses SET state='replaced',updated=? WHERE id=(SELECT license FROM requests WHERE id=? AND replacement=?)",
        now,input.id,k.id),
      sql(env,"INSERT INTO licenses(id,digest,tail,mode,product,state,note,prior,created,updated) "+
        "SELECT ?,?,?,l.mode,l.product,'new',l.note,l.id,?,? FROM licenses l JOIN requests r ON r.license=l.id WHERE r.id=? AND r.replacement=?",
        k.id,k.hash,k.tail,now,now,input.id,k.id)
    ])
    requireThat(result.results.length,'这份申请已处理，请刷新',409)
    return {approved:true,code:k.code}
  }
  throw new Problem(404,'接口不存在')
}

async function client(env, action, input) {
  const proof=await deviceProof(input,action)
  requireThat(proof,'设备验证失败，请检查系统时间',403)
  const {body,device}=proof
  const {build,attempt}=body
  const now=Date.now()
  requireThat(uuid(build) && (action==='reinstall' || uuid(attempt)))
  const pkg=await sql(env,'SELECT p.mode,p.id FROM products p JOIN builds b ON b.product=p.id WHERE b.id=?',build).first()
  requireThat(pkg,'未登记的安装包，请联系发布者',404)
  if (action==='finish') {
    const exit=body.exit
    requireThat(Number.isSafeInteger(exit) && exit>=-2147483648 && exit<=2147483647)
    const state=exit===0?'done':'retry'
    const match=" WHERE build=? AND attempt=? AND device=? AND mode='once'"
    const changed=await sql(env,"UPDATE licenses SET state=?,exit=?,updated=?"+match+" AND state='running' RETURNING id",
      state,exit,now,build,attempt,device).first()
    const repeated=changed || await sql(env,'SELECT id FROM licenses'+match+' AND state=? AND exit=?',build,attempt,device,state,exit).first()
    requireThat(repeated,'安装记录不匹配或已由管理员处理，请核实',409)
    return {state}
  }
  const code=clean(body.code,40,1)
  const hash=await digest(env.KEY_SECRET,code)
  if (action==='reinstall') {
    const reason=clean(body.reason ?? '',120)
    // An approval or rejection can race a retry after a lost response. Reuse the
    // same primary key even when the pending-only unique index no longer applies.
    requireThat(body.request===undefined || uuid(body.request))
    const req=await sql(env,"INSERT OR IGNORE INTO requests(id,license,device,reason,state,created) "+
      "SELECT ?,id,?,?,'pending',? FROM licenses WHERE digest=? AND product=? AND state IN ('done','active','running','retry') RETURNING id",
      body.request??id(),device,reason,now,hash,pkg.id).first()
    const existing=req || await sql(env,"SELECT r.id FROM requests r JOIN licenses l ON l.id=r.license WHERE l.digest=? AND l.product=? AND r.state='pending'",
      hash,pkg.id).first()
    requireThat(existing,'该授权码不适用或尚未使用',409)
    return {id:existing.id}
  }
  requireThat(action==='claim')
  const previous=body.previous || ''
  requireThat(!previous || uuid(previous))
  const state=pkg.mode==='once'?'running':'active'
  // Single conditional update: two devices cannot both take a new code. A retry
  // can only replace its immediate predecessor, never replay an earlier attempt.
  const claimed=await sql(env,'UPDATE licenses SET product=?,device=?,build=?,attempt=?,state=?,exit=NULL,updated=? '+
    'WHERE digest=? AND mode=? AND (product IS NULL OR product=?) AND '+
    "((state='new' AND ?='') OR (state='retry' AND device=? AND attempt=? AND attempt<>?)) RETURNING id",
    pkg.id,device,build,attempt,state,now,hash,pkg.mode,pkg.id,previous,device,previous,attempt).first()
  if (!claimed) {
    const row=await sql(env,'SELECT state,device,build,attempt FROM licenses WHERE digest=? AND mode=? AND product=?',hash,pkg.mode,pkg.id).first()
    requireThat(row,'授权码不正确或与产品、模式不匹配',403)
    requireThat(row.device===device && row.build===build && row.attempt===attempt && row.state===state,
      '该码已绑定或已使用。如需重装，请提交审批',409)
  }
  return {token:await permit(env,proof,pkg.id,pkg.mode)}
}

// Size guard adapted from workers-license-server/src/security.ts (MIT).
export async function readBody(request) {
  const max=16384
  requireThat(request.headers.get('Content-Type')?.split(';')[0]==='application/json','请使用 JSON',415)
  requireThat(Number(request.headers.get('Content-Length'))<=max,'请求过大',413)
  requireThat(request.body)
  const reader=request.body.getReader()
  const bytes=new Uint8Array(max)
  let used=0
  for (;;) {
    const {value,done}=await reader.read()
    if (done) break
    if (used+value.length>max) { await reader.cancel(); throw new Problem(413,'请求过大') }
    bytes.set(value,used)
    used+=value.length
  }
  try {
    const data=JSON.parse(new TextDecoder().decode(bytes.subarray(0,used)))
    if (data && typeof data==='object' && !Array.isArray(data)) return data
  } catch {}
  throw new Problem(400,'无效的 JSON')
}

export const securityHeaders={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'",
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
}

async function rateLimit(env, request, scope) {
  const ip=request.headers.get('cf-connecting-ip')
  if (!ip) return // Local service is reachable only over loopback.
  const now=Math.floor(Date.now()/60000)
  const bucket=await digest(env.KEY_SECRET,'ip:'+ip+':'+scope+':'+now)
  const quota=scope==='admin'?12:60
  const row=await sql(env,'INSERT INTO limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<? RETURNING count',
    bucket,now+5,quota).first()
  requireThat(row,'操作频繁，请稍后再试',429)
  if (row.count===1) await sql(env,'DELETE FROM limits WHERE until<?',now).run()
}

export async function api(request, env) {
  const json=(data,status=200)=>Response.json(data,{status,headers:securityHeaders})
  try {
    const url=new URL(request.url)
    requireThat(request.method==='POST','仅接受 POST',405)
    const origin=request.headers.get('Origin')
    requireThat(!origin || origin===url.origin,'来源不匹配',403)
    requireThat(env.KEY_SECRET?.length>=32 && env.SIGNING_JWK && env.ADMIN_TOKEN?.length>=32,'请先配置服务密钥',503)
    const [,scope,action]=/^\/api\/(admin|client)\/([a-z]+)$/.exec(url.pathname) || []
    requireThat(scope,'接口不存在',404)
    if (scope==='admin') {
      if (!await authorized(request,env.ADMIN_TOKEN)) {
        await rateLimit(env,request,scope)
        throw new Problem(401,'管理员令牌无效')
      }
      return json(await admin(env,action,await readBody(request)))
    }
    requireThat(['claim','finish','reinstall'].includes(action),'接口不存在',404)
    await rateLimit(env,request,scope)
    return json(await client(env,action,await readBody(request)))
  } catch (err) {
    if (err instanceof Problem) return json({error:err.message},err.status)
    console.error('ScriptLatch API error:',err.name)
    return json({error:'服务未能完成请求，请重试或检查数据库配置'},500)
  }
}
