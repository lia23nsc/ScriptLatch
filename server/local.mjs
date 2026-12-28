import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {createInterface} from 'node:readline'
import {randomBytes} from 'node:crypto'
import {api,readBody,securityHeaders} from './api.mjs'
import {newSecrets} from './keys.mjs'

const base=import.meta.dirname
const data=resolve(process.env.SL_DATA || join(process.env.LOCALAPPDATA||homedir(),'ScriptLatch Community','service'))
const file=join(data,'secrets.json')
const dbFile=join(data,'service.db')
const desktop=process.argv.includes('--desktop')
const port=Number(process.env.SL_PORT ?? 47832)
mkdirSync(data,{recursive:true,mode:0o700})
if (!existsSync(file)) {
  if (existsSync(dbFile)) throw new Error('缺少 secrets.json，请先恢复服务备份')
  writeFileSync(file,JSON.stringify(await newSecrets()),{flag:'wx',mode:0o600})
}
const config=JSON.parse(readFileSync(file,'utf8'))
const db=new DatabaseSync(dbFile)
db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;')
db.exec(readFileSync(join(base,'schema.sql'),'utf8'))

// Small D1 facade. Batches execute synchronously in one SQLite transaction.
const DB={
  prepare(text) {
    const statement=db.prepare(text)
    const bound=(...args)=>({
      bind:bound,
      first:()=>statement.get(...args),
      run:()=>statement.run(...args),
      all:()=>({results:statement.all(...args)})
    })
    return bound()
  },
  batch(items) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result=items.map(item=>item.all())
      db.exec('COMMIT')
      return result
    } catch(err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
}
const env={...config,DB}
const assets=new Map([
  ['/',['index.html','text/html; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],
  ['/style.css',['style.css','text/css; charset=utf-8']],['/launcher.bin',['launcher.bin','application/octet-stream']],
  ['/mark.svg',['mark.svg','image/svg+xml']],['/LICENSE.txt',['LICENSE.txt','text/plain; charset=utf-8']],
  ['/THIRD_PARTY.txt',['THIRD_PARTY.txt','text/plain; charset=utf-8']]
])
let origin, ticket, expiry
function freshLink() {
  ticket=randomBytes(32).toString('base64url')
  expiry=Date.now()+120000
  return origin+'/#open='+ticket
}

const server=createServer(async (req,res)=>{
  try {
    if (!origin || req.headers.host!==origin.slice(7) || !/^\/(?!\/)/.test(req.url)) {
      res.writeHead(403).end()
      return
    }
    const url=new URL(origin+req.url)
    if (req.method==='GET' && assets.has(url.pathname)) {
      const [name,type]=assets.get(url.pathname)
      const bytes=readFileSync(join(base,'public',name))
      res.writeHead(200,{...securityHeaders,'Content-Type':type,'Content-Length':bytes.length}).end(bytes)
      return
    }
    if (req.method!=='POST' || !url.pathname.startsWith('/api/')) {
      res.writeHead(404).end()
      return
    }
    const headers=new Headers()
    for (const key of ['authorization','content-type','content-length','origin']) {
      if (req.headers[key]) headers.set(key,req.headers[key])
    }
    const request=new Request(url,{method:'POST',headers,body:req,duplex:'half'})
    if (url.pathname==='/api/open') {
      const body=await readBody(request)
      if (!ticket || headers.get('origin')!==origin || Date.now()>expiry || body.ticket!==ticket) {
        res.writeHead(401,securityHeaders).end()
        return
      }
      ticket=null
      res.writeHead(200,{...securityHeaders,'Content-Type':'application/json'}).end(JSON.stringify({token:config.ADMIN_TOKEN}))
      return
    }
    const result=await api(request,env)
    res.writeHead(result.status,Object.fromEntries(result.headers)).end(await result.text())
  } catch {
    if (!res.headersSent) res.writeHead(400,securityHeaders)
    res.end()
  }
})
server.on('error',err=>{
  console.error(err.code==='EADDRINUSE'?'本机端口已占用，请检查是否已启动 ScriptLatch':'服务启动失败')
  process.exitCode=1
})
server.listen(port,'127.0.0.1',()=>{
  origin='http://127.0.0.1:'+server.address().port
  if (!desktop) {
    console.log('ScriptLatch  '+origin+'\n管理员配置  '+file+'\n按 Ctrl+C 停止服务')
    return
  }
  const input=createInterface({input:process.stdin})
  input.on('line',line=>{
    if (line==='open') console.log(freshLink())
    if (line==='stop') input.close()
  })
  input.on('close',()=>{
    server.closeAllConnections()
    server.close(()=>{db.close();process.exit(0)})
  })
  console.log(freshLink())
})
