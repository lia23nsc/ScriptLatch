// Prepare a clean, standalone Netlify directory outside the parent Git repository.
// This command never logs in or deploys. Its only input is the public issuer origin.
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {activationOrigin} from '../server/activation.mjs'

const origin=activationOrigin(process.argv[2])
if(!origin || origin==='https://issuer.invalid') throw Error('请提供正式授权服务的 HTTPS 地址')
const template=readFileSync('gateway/activation.js','utf8')
if(template.split('https://issuer.invalid').length!==2) throw Error('无法确定授权服务配置')
const handler=template.replace('https://issuer.invalid',origin)
const folder=mkdtempSync(join(tmpdir(),'ScriptLatch-Netlify-'))
const files=join(folder,'public')
const edge=join(folder,'netlify','edge-functions')
mkdirSync(files)
mkdirSync(edge,{recursive:true})
copyFileSync('gateway/netlify.toml',join(folder,'netlify.toml'))
for (const file of ['index.html','site.css','check.js']) copyFileSync('gateway/'+file,join(files,file))
copyFileSync('web/mark.svg',join(files,'mark.svg'))
copyFileSync('LICENSE',join(files,'LICENSE.txt'))
writeFileSync(join(edge,'activation.js'),handler)
writeFileSync(join(files,'edge-source.txt'),handler)
console.log(folder)
