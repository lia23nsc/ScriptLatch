import {CompactEncrypt, base64url} from 'jose'
import {BlobReader,Uint8ArrayWriter,ZipWriter,BlobWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {verifiedDirect} from '../server/activation.mjs'
import {dataSize,encryptedStream} from './data.mjs'

export const isEntry = path => /\.(py|ps1|bat|cmd)$/i.test(path)
export const isScript = path => isEntry(path) || /\.(pyw|psm1|psd1)$/i.test(path)
export const maxBytes = 16 * 1024 * 1024
export const isViewable = path => /\.(pdf|png|jpe?g|bmp|gif)$/i.test(path)
export const viewTypes = 'PDF、JPG、PNG、BMP 和 GIF（首帧）'
// The same defaults apply to the file picker, folder picker and drag-and-drop.
const privateFolder=/(^|\/)(\.git|\.svn|\.hg|\.ssh|\.aws|\.wrangler|\.netlify|\.vscode|\.idea|__pycache__)(\/|$)/i
const privateFile=/(^|\/)(\.env|\.envrc|\.dev\.vars|\.npmrc|\.pypirc|\.gitconfig|\.gitignore|secrets\.json|credentials\.json|id_rsa|id_ed25519|ScriptLatch-授权码[^/]*\.txt)(\.|$)|\.(pfx|pem|key|p12|pyc|log|bak|lic|(?:db|sqlite3?)(?:-shm|-wal|-journal)?)$/i
export function defaultAction(path) {
  if (privateFolder.test(path) || privateFile.test(path)) return 'exclude'
  return isScript(path)?'encrypt':'external'
}

// Presets never undo an explicit exclusion or publish a previously private path.
export function applyScope(files,scope) {
  if(scope!=='scripts' && scope!=='all') throw Error('请选择加密范围')
  for(const f of files) {
    if(f.action==='exclude') continue
    f.action=scope==='all' || isScript(f.path) || f.privateRoot || defaultAction(f.path)==='exclude'?'encrypt':'external'
  }
}

export function planFiles(files) {
  const plan={encrypt:[],external:[],exclude:[],review:[],protectedBytes:0,externalBytes:0,dataBytes:0}
  for(const f of files) {
    if (f.action==='exclude') {
      plan.exclude.push(f)
      continue
    }
    if (!Number.isSafeInteger(f.file.size) || f.file.size<0) throw Error('文件大小无效，请重新选择')
    if (f.action==='encrypt') {
      plan.encrypt.push(f)
      plan.protectedBytes+=f.file.size
    } else if (f.action==='external') {
      plan.external.push(f)
      plan.externalBytes+=f.file.size
    } else throw Error('请选择加密、外置或排除')
    if(f.privateRoot || defaultAction(f.path)==='exclude' || (f.action==='external' && isScript(f.path))) plan.review.push(f)
  }
  plan.sidecar=plan.protectedBytes>maxBytes || plan.encrypt.length>512
  if(plan.sidecar) plan.dataBytes=plan.encrypt.reduce((total,f)=>total+dataSize(f.file.size),0)
  return plan
}

export function safePath(path) {
  return path.length <= 180 && !/[\0-\x1f<>:"\\|?*\u202a-\u202e\u2066-\u2069]/.test(path) &&
    path.split('/').every(p => p && !/[. ]$/.test(p) && !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(p) &&
      !['__proto__','constructor','prototype'].includes(p))
}

export function validate(files,entry,{view=false,stream=false}={}) {
  const plan=planFiles(files)
  if(view) {
    if(entry) throw Error('受限查看不能运行脚本')
    if(plan.external.length) throw Error('受限查看不允许明文外置，请选择全部加密或排除外置项。')
    if(!plan.encrypt.some(f=>isViewable(f.path) && f.file.size>0))
      throw Error('没有可查看的资料。请加入非空的 '+viewTypes+'。其他格式不能查看或导出。')
  } else if (!isEntry(entry) || !plan.encrypt.some(f=>f.path===entry)) throw Error('请选择要加密的入口脚本')
  if(files.length>10000 || plan.protectedBytes+plan.externalBytes>16*1024**4) throw Error('每个项目最多 10000 个文件，合计不超过 16 TiB')
  if (plan.sidecar && !stream) throw Error('单个 EXE 最多加密 512 项、合计 16 MiB。请使用交付文件夹或交付 ZIP。')
  const paths=new Set()
  for (const {path} of [...plan.encrypt,...plan.external]) {
    if (!safePath(path)) throw Error('Windows 不支持此路径或路径过长：'+path)
    const folded=path.toLowerCase()
    if (paths.has(folded)) throw Error('文件重名：'+path)
    paths.add(folded)
  }
  for(const path of paths) {
    for(let i=path.indexOf('/');i>=0;i=path.indexOf('/',i+1))
      if(paths.has(path.slice(0,i))) throw Error('文件与目录重名：'+path)
  }
  return plan
}

export function activationRoutes(server,{activationOrigin,directOrigin}) {
  // Keep the original gateway as the stable license namespace. The preferred
  // transport is optional and may only point at the exact Worker issuing the build.
  if(directOrigin!==undefined && (directOrigin!==server ||
    verifiedDirect(activationOrigin,directOrigin+'|'+activationOrigin)!==server))
    throw Error('直连服务与已验证的客户网关不匹配，请检查部署配置')
  return {server:activationOrigin??server,direct:directOrigin}
}

// Files and archives stay on this device. Only the chosen product ID goes to the build API.
export async function pack({files,entry='',server,launcher,register,view=false,filename,onData}) {
  const {encrypt,external,sidecar,dataBytes}=validate(files,entry,{view,stream:typeof onData==='function'})
  if (launcher[0]!==77 || launcher[1]!==90) throw Error('启动器模板损坏，请重新构建')
  const record=({path,file})=>({path,size:file.size})
  const assets=external.map(record)
  const encoder=new TextEncoder()
  let payload,data,dataKey
  if(sidecar) {
    if(!filename || !safePath(filename) || filename.includes('/') || !/\.exe$/i.test(filename)) throw Error('启动器名称无效')
    data={path:filename.slice(0,-4)+'.sldata',size:dataBytes}
    if(assets.some(a=>a.path.split('/')[0].toLowerCase()===data.path.toLowerCase())) throw Error('加密数据文件与外置文件重名，请修改产品名称。')
    dataKey=crypto.getRandomValues(new Uint8Array(32))
    payload=encoder.encode(JSON.stringify({key:base64url.encode(dataKey),files:encrypt.map(record)}))
  } else {
    const archive=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false})
    for (const {path,file} of encrypt) await archive.add(path,new BlobReader(file))
    payload=await archive.close()
  }
  const registration=await register()
  const {product,build,key,publicKey}=registration
  const sl={v:view||sidecar?2:1,view:view||undefined,data,product:product.id,name:product.name,mode:product.mode,build,...activationRoutes(server,registration),publicKey,entry,assets}
  if (encoder.encode(JSON.stringify(sl)).length>1100000) throw Error('外部清单过长，请改用仅选择脚本方式')
  let jwe
  try {
    jwe=await new CompactEncrypt(payload).setProtectedHeader({alg:'dir',enc:'A256GCM',sl})
      .encrypt(base64url.decode(key))
  } finally {payload.fill(0)}
  const bytes=encoder.encode(jwe)
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  const size=new DataView(new ArrayBuffer(4))
  size.setUint32(0,bytes.byteLength,true)
  if(data) onData({...data,key:dataKey,files:encrypt})
  return new Blob([launcher,bytes,digest,size,'SLPKG1\r\n'],{type:'application/octet-stream'})
}

export async function delivery({filename,output,files,writable,progress,signal,data}) {
  const {external,externalBytes}=planFiles(files)
  const entries=[{file:output,path:filename},...(data?[{file:data,path:data.path,sealed:true}]:[]),...external]
  const total=output.size+externalBytes+(data?.size??0)
  if (!writable && total>128*1024**2) throw Error('大包需要使用支持本地文件写入的桌面版 Edge 或 Chrome')
  const zip=new ZipWriter(writable || new BlobWriter('application/zip'),{
    useWebWorkers:false,level:0,zip64:total>=0xff000000,signal
  })
  let offset=0
  try {
    for (const {path,file,zip:source,sealed} of entries) {
      signal?.throwIfAborted()
      const options={onprogress:n=>{progress?.((offset+n)/total)}}
      if(sealed) await zip.add(path,encryptedStream(data.files,data.key,signal),options)
      else if(!source) await zip.add(path,new BlobReader(file),options)
      else {
        // Stream one external member straight into the delivery ZIP. The compressed
        // project and external installers are never materialised as a single Blob.
        let seen=0
        const pipe=new TransformStream({transform(chunk,controller) {
          seen+=chunk.length
          if(seen>file.size) throw Error('ZIP 内文件长度不符')
          controller.enqueue(chunk)
        }})
        const abort=new AbortController()
        const stop=()=>abort.abort()
        signal?.addEventListener('abort',stop,{once:true})
        const transfers=[]
        try {
          transfers.push(source.getData(pipe.writable,{checkCrc32:true,useWebWorkers:false,signal:abort.signal}))
          transfers.push(zip.add(path,pipe.readable,{...options,signal:abort.signal}))
          await Promise.all(transfers)
          if(seen!==file.size) throw Error('ZIP 内文件长度不符')
        } catch {
          stop()
          // The ZIP writer can still hold the destination lock after a reader error.
          await Promise.allSettled(transfers)
          signal?.throwIfAborted()
          throw Error('外置文件读取或写入失败，请检查 ZIP 和磁盘空间。文件为 '+path)
        } finally {signal?.removeEventListener('abort',stop)}
      }
      offset+=file.size
    }
    return await zip.close()
  } catch (err) {
    if (writable) await writable.abort().catch(()=>{})
    throw err
  }
}
