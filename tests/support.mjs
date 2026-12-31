import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {mkdtempSync,readFileSync,mkdirSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {b64} from '../server/crypto.mjs'

export function workspace(prefix='run') {
  const root=resolve('artifacts','tests')
  mkdirSync(root,{recursive:true})
  return mkdtempSync(join(root,prefix+'-'))
}

export async function start({data=workspace('server'),folder='server',port=0}={}) {
  const runtime=resolve(folder,'runtime','node.exe')
  const processServer=spawn(existsSync(runtime)?runtime:process.execPath,[join(folder,'local.mjs'),'--desktop'],{
    env:{...process.env,SL_DATA:data,SL_PORT:String(port)},windowsHide:true,stdio:['pipe','pipe','inherit']})
  const output=createInterface({input:processServer.stdout})
  const opened=once(output,'line').then(([line])=>new URL(line))
  const end=once(processServer,'exit')
  const url=await Promise.race([opened,end.then(([code])=>{throw Error('server exited: '+code)})])
  const secrets=JSON.parse(readFileSync(join(data,'secrets.json')))
  const origin=url.origin
  const api=connect(origin,secrets.ADMIN_TOKEN)
  return {...api,origin,secrets,data,url,processServer, async stop(){
    if (processServer.exitCode===null) processServer.stdin.end('stop\n')
    await end
  }}
}

export function connect(origin,token) {
  const send=async (path,input={},headers={})=>{
    const res=await fetch(origin+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(input)})
    const text=await res.text()
    return {status:res.status,...(text && JSON.parse(text))}
  }
  async function admin(action,data={},status=200) {
    const r=await send('admin/'+action,data,{Authorization:'Bearer '+token})
    assert.equal(r.status,status,r.error ?? action)
    return r
  }
  async function device() {
    const sign=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
    const wrapKey=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,
      publicExponent:Uint8Array.of(1,0,1),hash:'SHA-256'},false,['encrypt','decrypt'])
    const wrap=(await crypto.subtle.exportKey('jwk',wrapKey.publicKey)).n
    const pub=b64(new Uint8Array(await crypto.subtle.exportKey('raw',sign.publicKey)))
    async function proof(op,body) {
      const encode=str=>new TextEncoder().encode(str)
      const payload=b64(encode(JSON.stringify({op,pub,wrap,time:Date.now(),...body})))
      const signature=b64(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},sign.privateKey,encode(payload))))
      return {payload,signature}
    }
    return {proof,wrapKey,async call(action,body,status=200){
      const r=await send('client/'+action,await proof(action,body))
      if(status!==null) assert.equal(r.status,status,r.error ?? action)
      return r
    }}
  }
  return {send,admin,device}
}

export async function until(fn,ms=15000) {
  const end=Date.now()+ms
  while(Date.now()<=end) {
    if (await fn()) return
    await wait(80)
  }
  throw new Error('Condition not met before timeout')
}

export function run(file,code='',choice='RUN',reason='',args=['--console']) {
  const env={...process.env}
  delete env.SL_TEST_ADMIN
  delete env.SL_TEST_ORIGIN
  const p=spawn(file,args,{env,windowsHide:true,timeout:30000})
  let output=''
  p.stdout.on('data',data=>output+=data.toString())
  p.stderr.on('data',data=>output+=data.toString())
  p.stdin.on('error',err=>{if (err.code!=='EPIPE') throw err})
  p.stdin.end(choice+'\n'+code+'\n'+reason+'\n')
  return once(p,'close').then(([exit])=>({exit,output}))
}
