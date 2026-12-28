// Prepare a clean, standalone Netlify directory outside the parent Git repository.
// This command never logs in or deploys. Its only input is the public issuer origin.
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {join,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {activationOrigin} from '../server/activation.mjs'

export function gatewayTemplates() {
  const inputs=['gateway/activation.js','gateway/index.html','gateway/site.css','gateway/check.js',
    'gateway/netlify.toml','web/mark.svg','LICENSE']
  return Object.fromEntries(inputs.map(file=>[basename(file),readFileSync(file,'utf8')]))
}

export function gatewaySource(value,templates) {
  const origin=activationOrigin(value)
  if(!origin || origin==='https://issuer.invalid' || !/^https:\/\/[a-z0-9.:\[\]-]+$/.test(origin))
    throw Error('请提供正式授权服务的 HTTPS 地址')
  const template=templates['activation.js']
  if(template.split('https://issuer.invalid').length!==2) throw Error('无法确定授权服务配置')
  return template.replace('https://issuer.invalid',()=>origin)
}

export function prepareGateway(parent,value,templates=gatewayTemplates()) {
  const handler=gatewaySource(value,templates)
  const folder=mkdtempSync(join(parent,'ScriptLatch-Netlify-'))
  const files=join(folder,'public')
  const edge=join(folder,'netlify','edge-functions')
  mkdirSync(files)
  mkdirSync(edge,{recursive:true})
  writeFileSync(join(folder,'netlify.toml'),templates['netlify.toml'])
  for(const name of ['index.html','site.css','check.js','mark.svg']) writeFileSync(join(files,name),templates[name])
  writeFileSync(join(files,'LICENSE.txt'),templates.LICENSE)
  writeFileSync(join(edge,'activation.js'),handler)
  writeFileSync(join(files,'edge-source.txt'),handler)
  return folder
}

if(import.meta.main && basename(import.meta.filename)==='gateway.mjs')
  console.log(prepareGateway(tmpdir(),process.argv[2]))
