// The installer carries the same locked Wrangler CLI used in CI. A machine running
// Community does not need a global npm, Wrangler, or a registry download at first use.
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {Uint8ArrayReader,Uint8ArrayWriter,ZipWriter} from '@zip.js/zip.js/lib/zip-core.js'

mkdirSync('artifacts',{recursive:true})
const lock=readFileSync('package-lock.json')
const stamp=createHash('sha256').update(lock).update(readFileSync(import.meta.filename)).digest('hex')
const cache='artifacts/toolkit.build'
if(existsSync(cache)&&existsSync('dist/Cloudflare.zip')&&existsSync('artifacts/toolkit.sha256')&&
    readFileSync(cache,'utf8')===stamp && createHash('sha256').update(readFileSync('dist/Cloudflare.zip')).digest('hex')===readFileSync('artifacts/toolkit.sha256','utf8')) {
  console.log('Cloudflare.zip verified')
} else {
  await bundle()
}

async function bundle() {
  const {packages}=JSON.parse(lock)
  const zip=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,level:6})
  const included=new Set()
  async function add(name,bytes) {
    await zip.add(name,new Uint8ArrayReader(bytes))
  }
  async function directory(path) {
    for(const item of readdirSync(path,{withFileTypes:true})) {
      if(item.name==='node_modules'||item.name.startsWith('.')||item.name.endsWith('.map')) continue
      const file=path+'/'+item.name
      if(item.isDirectory()) await directory(file)
      else if(item.isFile()) await add(file,readFileSync(file))
      else throw Error('部署工具中不能有链接文件')
    }
  }
  async function include(name) {
    if(included.has(name)) return
    const root='node_modules/'+name
    const entry=packages[root]
    if(!entry?.integrity || !existsSync(root) || JSON.parse(readFileSync(root+'/package.json')).version!==entry.version)
      throw Error('部署依赖与锁文件不一致，请先 npm ci --ignore-scripts')
    included.add(name)
    await directory(root)
    for (const dependency of Object.keys(entry.dependencies??{})) await include(dependency)
  }
  await include('wrangler')
  await include('@esbuild/win32-x64')
  await include('@cloudflare/workerd-windows-64')
  const notices=[...included].sort().map(name=>{
    const entry=packages['node_modules/'+name]
    return name+' '+entry.version+'   '+entry.license
  })
  await add('NOTICE.txt',Buffer.from(notices.join('\n')+'\n\nCloudflare Workers SDK and workerd: Copyright Cloudflare, Inc. Apache-2.0.\nSee Apache-2.0.txt and individual license files under node_modules.\n'))
  await add('Apache-2.0.txt',readFileSync('node_modules/detect-libc/LICENSE'))
  const content=await zip.close()
  mkdirSync('dist',{recursive:true})
  writeFileSync('dist/Cloudflare.zip',content)
  writeFileSync('artifacts/toolkit.sha256',createHash('sha256').update(content).digest('hex'))
  writeFileSync(cache,stamp)
  console.log('Cloudflare.zip',included.size,'packages,',content.length,'bytes')
}
