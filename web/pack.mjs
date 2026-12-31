import {CompactEncrypt, base64url} from 'jose'
import {BlobReader,Uint8ArrayWriter,ZipWriter,BlobWriter} from '@zip.js/zip.js/lib/zip-core.js'
import {verifiedDirect} from '../server/activation.mjs'

export const isEntry = path => /\.(py|ps1|bat|cmd)$/i.test(path)
export const isScript = path => isEntry(path) || /\.(pyw|psm1|psd1)$/i.test(path)
export const maxBytes = 16 * 1024 * 1024
// The same defaults apply to the file picker, folder picker and drag-and-drop.
const privateFolder=/(^|\/)(\.git|\.svn|\.hg|\.ssh|\.aws|\.wrangler|\.netlify|\.vscode|\.idea|__pycache__)(\/|$)/i
const privateFile=/(^|\/)(\.env|\.envrc|\.dev\.vars|\.npmrc|\.pypirc|\.gitconfig|\.gitignore|secrets\.json|credentials\.json|id_rsa|id_ed25519|ScriptLatch-授权码[^/]*\.txt)(\.|$)|\.(pfx|pem|key|p12|pyc|log|bak|lic|(?:db|sqlite3?)(?:-shm|-wal|-journal)?)$/i
export function defaultAction(path) {
  if (privateFolder.test(path) || privateFile.test(path)) return 'exclude'
  return isScript(path)?'encrypt':'external'
}

export function planFiles(files) {
  const plan={encrypt:[],external:[],exclude:[],review:[],protectedBytes:0,externalBytes:0}
  for(const f of files) {
    if (f.action==='exclude') {
      plan.exclude.push(f)
      continue
    }
    if (f.action==='encrypt') {
      plan.encrypt.push(f)
      plan.protectedBytes+=f.file.size
    } else if (f.action==='external') {
      plan.external.push(f)
      plan.externalBytes+=f.file.size
    } else throw Error('请选择加密、外置或排除')
    if(f.privateRoot || defaultAction(f.path)==='exclude' || (f.action==='external' && isScript(f.path))) plan.review.push(f)
  }
  return plan
}

export function safePath(path) {
  return path.length <= 180 && !/[\0-\x1f<>:"\\|?*\u202a-\u202e\u2066-\u2069]/.test(path) &&
    path.split('/').every(p => p && !/[. ]$/.test(p) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p) &&
      !['__proto__','constructor','prototype'].includes(p))
}

export function validate(files,entry) {
  const plan=planFiles(files)
  if (!isEntry(entry) || !plan.encrypt.some(f=>f.path===entry)) throw Error('请选择要加密的入口脚本')
  if (files.length>10000 || plan.encrypt.length>512) throw Error('最多 10000 个文件，其中可加密 512 个')
  if (plan.protectedBytes>maxBytes) throw Error('加密内容合计不能超过 16 MB，安装资源请保留在外部')
  const paths=new Set()
  for (const {path} of [...plan.encrypt,...plan.external]) {
    if (!safePath(path)) throw Error('Windows 不支持此路径或路径过长：'+path)
    const folded=path.toLowerCase()
    if (paths.has(folded)) throw Error('文件重名：'+path)
    paths.add(folded)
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
export async function pack({files,entry,server,launcher,register}) {
  const {encrypt,external}=validate(files,entry)
  if (launcher[0]!==77 || launcher[1]!==90) throw Error('启动器模板损坏，请重新构建')
  const archive=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false})
  const assets=external.map(({path,file})=>({path,size:file.size}))
  for (const {path,file} of encrypt) await archive.add(path,new BlobReader(file))
  const zip=await archive.close()
  const registration=await register()
  const {product,build,key,publicKey}=registration
  const sl={v:1,product:product.id,name:product.name,mode:product.mode,build,...activationRoutes(server,registration),publicKey,entry,assets}
  const encoder=new TextEncoder()
  if (encoder.encode(JSON.stringify(sl)).length>1100000) throw Error('外部清单过长，请改用仅选择脚本方式')
  const jwe=await new CompactEncrypt(zip).setProtectedHeader({alg:'dir',enc:'A256GCM',sl})
    .encrypt(base64url.decode(key))
  const bytes=encoder.encode(jwe)
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  const size=new DataView(new ArrayBuffer(4))
  size.setUint32(0,bytes.byteLength,true)
  return new Blob([launcher,bytes,digest,size,'SLPKG1\r\n'],{type:'application/octet-stream'})
}

export async function delivery({filename,output,files,writable,progress,signal}) {
  const {external,externalBytes}=planFiles(files)
  const entries=[{file:output,path:filename},...external]
  const total=output.size+externalBytes
  if (!writable && total>128*1024**2) throw Error('大包需要使用支持本地文件写入的桌面版 Edge 或 Chrome')
  const zip=new ZipWriter(writable || new BlobWriter('application/zip'),{
    useWebWorkers:false,level:0,zip64:total>=0xff000000,signal
  })
  let offset=0
  try {
    for (const {path,file,zip:source} of entries) {
      signal?.throwIfAborted()
      const options={onprogress:n=>{progress?.((offset+n)/total)}}
      if(!source) await zip.add(path,new BlobReader(file),options)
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
