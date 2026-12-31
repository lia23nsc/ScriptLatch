import {BlobReader,ZipReader} from '@zip.js/zip.js/lib/zip-core.js'
import {defaultAction,isEntry,maxBytes,safePath,validate} from './pack.mjs'

// Only open a ZIP automatically when the selection has no project entry.
// Never mix the archive's parent directory (e.g. notes or backups) into a delivery.
export function archiveChoice(items) {
  const visible=items.filter(f=>defaultAction(f.path)!=='exclude')
  if(visible.some(f=>isEntry(f.path))) return null
  const candidates=visible.filter(f=>/\.zip$/i.test(f.path))
  if(candidates.length>1) throw Error('发现多个 ZIP。请单独拖入要打包的 ZIP，其他压缩包不会自动合并。')
  return candidates[0] || null
}

const priority=['一键安装','开始安装','安装','setup','install','解压并安装','启动','start','run','main','app']
export function recommend(entries) {
  if(entries.length===1) return entries[0]
  const ranked=entries.map(path=>{
    const parts=path.split('/')
    const name=parts.pop().replace(/\.[^.]+$/,'').replace(/^\d+[-_ ]*/,'').toLowerCase()
    return {path,depth:parts.length,rank:priority.indexOf(name)}
  }).filter(f=>f.rank>=0).sort((a,b)=>a.depth-b.depth || a.rank-b.rank)
  const [first,next]=ranked
  if(!first || (next && first.depth===next.depth && first.rank===next.rank)) return ''
  // Don't prefer a nested helper script to unrecognised root entries.
  if(entries.some(p=>p.split('/').length-1<first.depth)) return ''
  return first.path
}

export function diagnose(files,entry,name,options={}) {
  if(!files.length) return ''
  if(!options.view) {
    if(!files.some(f=>isEntry(f.path))) return '没有可运行的入口。请放入 .bat、.cmd、.ps1 或 .py 脚本，或选择包含脚本的 ZIP。'
    if(!files.some(f=>isEntry(f.path) && f.action==='encrypt')) return '请把入口脚本设为「加密」。'
    if(!entry) return '有多个候选脚本，请在「入口脚本」中选择实际启动安装的文件。'
  }
  if(!name) return '请填写有效的产品名称或选择已有产品。'
  try {validate(files,entry,options)} catch(e) {return e.message}
  return ''
}

// Entry data stays on disk until it is selected for encryption or streamed to delivery.
class DiskZip extends BlobReader {
  async readUint8Array(offset,length) {
    if(length>32*1024*1024) throw Error('ZIP 目录索引过大，请拆分项目。')
    return super.readUint8Array(offset,length)
  }
}
function checkNames(entries) {
  const paths=new Map()
  const parents=new Set()
  for(const {path,directory} of entries) {
    const key=path.toLowerCase()
    if(!safePath(path) || path.includes('\uFFFD')) throw Error('ZIP 存在不安全或过长的路径，请检查文件名。')
    if(paths.has(key)) throw Error('ZIP 内有重名文件或目录，请改名后重新压缩。')
    paths.set(key,directory)
    for(let i=key.indexOf('/');i!==-1;i=key.indexOf('/',i+1)) parents.add(key.slice(0,i))
  }
  for(const parent of parents) if(paths.get(parent)===false) throw Error('ZIP 内的文件与目录同名，请检查目录结构。')
}

export async function readArchive(file) {
  const reader=new ZipReader(new DiskZip(file),{useWebWorkers:false,filenameEncoding:'gb18030'})
  const entries=[]
  let total=0
  try {
    for await(const zip of reader.getEntriesGenerator()) {
      if(entries.length>=10000) throw Error('ZIP 中的项目超过 10000 项，请拆分后重试。')
      if(zip.diskNumberStart) throw Error('ZIP 是分卷压缩包，请先解压再导入。')
      if(zip.encrypted) throw Error('ZIP 已设置密码。请先自行解压，再选择项目文件夹。')
      if(zip.symlink || (zip.externalFileAttributes&0x400) || ((zip.unixMode&0xf000)===0xa000))
        throw Error('ZIP 包含链接或重定向文件，请换用普通文件。')
      if(![0,8].includes(zip.compressionMethod)) throw Error('ZIP 压缩方式不支持，请使用标准 ZIP 或直接选择已解压的文件夹。')
      const size=zip.uncompressedSize
      total+=size
      if(!Number.isSafeInteger(size) || size<0 || !Number.isSafeInteger(total) || (zip.directory && size))
        throw Error('ZIP 文件长度无效，请重新压缩。')
      const path=zip.filename.replaceAll('\\','/').replace(/\/$/,'')
      entries.push({path,directory:zip.directory,zip,file:{size},action:defaultAction(path)})
    }
    checkNames(entries)
    const files=entries.filter(f=>!f.directory)
    if(!files.length) throw Error('ZIP 内没有文件，请重新选择。')
    const first=files[0].path.split('/')[0]
    const prefix=entries.every(f=>f.path.startsWith(first+'/') || (f.directory && f.path===first)) ? first+'/' : ''
    for(const item of files) item.path=item.path.slice(prefix.length)
    return {reader,files,prefix}
  } catch(e) {
    await reader.close()
    if(e.message.startsWith('ZIP')) throw e
    throw Error('无法读取 ZIP。请确认压缩包完整、已下载到本机，且未加密或分卷。')
  }
}

export async function prepareScripts(files) {
  if(!files.some(f=>f.zip)) return files
  const result=[]
  let remaining=maxBytes
  for(const item of files) {
    if(item.action!=='encrypt') {result.push(item);continue}
    const size=item.file.size
    if(size>remaining) throw Error('单个 EXE 加密内容超过 16 MiB，请使用交付文件夹或交付 ZIP。')
    remaining-=size
    const bytes=new Uint8Array(size)
    let offset=0
    try {
      await item.zip.getData(new WritableStream({write(part) {
        if(offset+part.length>size) throw Error('length')
        bytes.set(part,offset)
        offset+=part.length
      }}),{checkCrc32:true,useWebWorkers:false})
      if(offset!==size) throw Error('length')
    } catch {throw Error('ZIP 条目校验失败，请重新选择完整压缩包。文件为 '+item.path)}
    result.push({...item,file:new Blob([bytes])})
  }
  return result
}
