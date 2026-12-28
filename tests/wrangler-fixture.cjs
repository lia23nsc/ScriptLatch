// Minimal offline stand-in for Wrangler's side effects. Never runs a network client.
const {readFileSync,writeFileSync}=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const args=process.argv.slice(2)
const id='a'.repeat(32)
assert.equal(process.env.CLOUDFLARE_AUTH_USE_KEYRING,'false')
assert.equal(process.env.CLOUDFLARE_API_TOKEN,undefined)
assert.equal(process.env.USERPROFILE,process.cwd())
const mark=join(process.cwd(),'authorized')
if(args[0]==='login'){
  assert.ok(args.includes('--browser=false'))
  assert.ok(args.includes('d1:write'))
  writeFileSync(mark,'ok')
} else {
  assert.equal(readFileSync(mark,'utf8'),'ok')
  if(args[0]==='whoami') {
    assert.ok(args.includes('--json'))
    console.log(JSON.stringify({loggedIn:true,accounts:[{id,name:'测试团队'},{id:'b'.repeat(32),name:'备用团队'}]}))
  } else if(args[0]!=='logout') {
    assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,id)
    const config=args[args.indexOf('--config')+1]
    const settings=JSON.parse(readFileSync(config,'utf8'))
    assert.equal(settings.account_id,id)
    if(args[0]==='d1' && args[1]==='create') {
      assert.ok(args.includes('--update-config') && args.includes('--binding'))
      settings.d1_databases=[{database_name:args[2],binding:'DB',database_id:require('node:crypto').randomUUID()}]
      writeFileSync(config,JSON.stringify(settings))
    } else if(args[0]==='d1' && args[1]==='execute') {
      assert.ok(args.includes('--remote') && args.includes('--yes'))
      assert.equal(settings.d1_databases.length,1)
    } else if(args[0]==='deploy') {
      assert.ok(args.includes('--secrets-file'))
      const result={type:'deploy',worker_name:settings.name,targets:[settings.name+'.fixture.workers.dev']}
      writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH,JSON.stringify(result)+'\n')
    } else throw Error('Unexpected command')
  }
}
