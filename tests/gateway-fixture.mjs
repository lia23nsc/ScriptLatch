// Test-only IPC peer. No browser, credentials, CLI or external hosts are used.
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'

const lines=createInterface({input:process.stdin})
const input=lines[Symbol.asyncIterator]()
const next=async()=>(await input.next()).value
const send=value=>console.log(JSON.stringify(value))
const origin='https://scriptlatch-example.netlify.app'
const options=JSON.parse(await next())
assert.deepEqual(Object.keys(options).sort(),['check','issuer'])
if(options.check){
  assert.equal(options.check,origin)
  assert.equal(options.issuer,null)
  send({kind:'ready',phase:'checked',origin,elapsed:27})
} else {
  assert.match(options.issuer,/\.fixture\.workers\.dev$/)
  send({kind:'sites',sites:[
    {id:'n0',kind:'new',label:'example · Free',name:'scriptlatch-example'},
    {id:'n1',kind:'empty',label:'example · Free',name:'empty-example'}
  ]})
  assert.equal(await next(),'n0')
  send({kind:'retry',phase:'visibility',origin})
  assert.equal(await next(),'retry')
  send({kind:'verified',origin})
  assert.equal(await next(),'switch')
  send({kind:'stage',phase:'switch'})
  send({kind:'ready',phase:'switched',origin})
}
lines.close()
process.stdin.unref()
