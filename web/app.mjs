import {createIcons,Package,KeyRound,ClipboardCheck,History,CircleHelp,LogOut,Plus,RefreshCw,
  Files,FlaskConical,RotateCcw,FileCode2,FolderOpen,ShieldCheck,Settings2,PackageCheck,
  Monitor,Download,ArrowUpRight,Search,X,File as FileIcon,ArrowRight,Copy,CheckCheck,Clock3} from 'lucide'
import {isEntry,isScript,isViewable,viewTypes,applyScope,defaultAction,planFiles,pack,validate,delivery,activationRoutes} from './pack.mjs'
import {archiveChoice,diagnose,prepareScripts,readArchive,recommend} from './project.mjs'

const $=id=>document.getElementById(id)
const all=s=>Array.from(document.querySelectorAll(s))
const local=location.hostname==='127.0.0.1' || location.hostname==='localhost'
const labels={once:'一次授权',offline:'永久离线',new:'未使用',running:'进行中',retry:'可重试',done:'已使用',
  active:'已激活',replaced:'已替换',pending:'待审批',approved:'已同意',rejected:'已拒绝'}
const titles={
  pack:['打包工作台','加密脚本与资源，或将 PDF 和图片打包为带授权的查看器'],
  codes:['授权码','管理产品专属码和通用码，查看每次授权的使用状态'],
  review:['重装审批','核实申请后换发新码，旧码将停止在线授权'],
  history:['操作记录','最近 150 条发码、激活与审批记录']
}
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const date=value=>new Date(value).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',year:'numeric',hour12:false})
const icon=name=>'<i data-icon="'+name+'"></i>'
const icons={Package,KeyRound,ClipboardCheck,History,CircleHelp,LogOut,Plus,RefreshCw,Files,FlaskConical,
  RotateCcw,FileCode2,FolderOpen,ShieldCheck,Settings2,PackageCheck,Monitor,Download,ArrowUpRight,
  Search,X,Copy,ArrowRight,File:FileIcon,CheckCheck,Clock3}
function paint() {
  // Keep existing SVGs untouched when refreshing individual lists.
  for (const i of all('i[data-lucide]')) {i.dataset.icon=i.dataset.lucide;i.removeAttribute('data-lucide')}
  createIcons({icons,nameAttr:'data-icon'})
  for (const i of all('svg[data-icon]')) i.removeAttribute('data-icon')
}
function size(n) {
  if(n<1024) return n+' B'
  const level=Math.min(Math.floor(Math.log(n)/Math.log(1024)),3)
  return Number((n/1024**level).toFixed(1))+' '+['B','KB','MB','GB'][level]
}
const tag=name=>'<span class="tag '+escape(name)+'">'+escape(labels[name])+'</span>'
const mode=()=>document.querySelector('input[name=mode]:checked').value
let token='',data,view='pack',filter='',page=0,files=[],filePage=0,existing=false,busy=false
let serial=0,toastTimer,closing,writing
function error(id,msg) { $(id).textContent=msg }
function toast(message) {
  clearTimeout(toastTimer)
  $('toast').textContent=message
  $('toast').hidden=false
  toastTimer=setTimeout(()=>$('toast').hidden=true,2700)
}
function bind(id,fn,target='modal-error') {
  $(id).onclick=async e=>{
    const button=e.currentTarget
    if(button.disabled) return
    try {
      error(target,'')
      button.disabled=true
      await fn(e)
    } catch(err) { error(target,err.message) }
    finally { button.disabled=false }
  }
}
function close() {
  if($('close').disabled) return
  if(writing) { writing.abort(); return }
  if(!$('modal').open) return
  $('modal').classList.add('closing')
  closing=setTimeout(()=>{
    $('modal').close()
    $('body').replaceChildren()
  },matchMedia('(prefers-reduced-motion: reduce)').matches?0:120)
}
function modal(title,contents) {
  clearTimeout(closing)
  $('modal').classList.remove('closing')
  $('modal-title').textContent=title
  $('body').innerHTML=contents
  error('modal-error','')
  paint()
  if(!$('modal').open) $('modal').showModal()
  $('modal').scrollTop=0
}
$('close').onclick=close
$('modal').oncancel=e=>{e.preventDefault();close()}
function logout() {
  token=''
  location.replace(location.pathname)
}
$('logout').onclick=logout
async function post(path,body={}) {
  let response
  try {
    response=await fetch('/api/'+path,{method:'POST',body:JSON.stringify(body),
      headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      signal:AbortSignal.timeout(20000),redirect:'error'})
  } catch { throw Error('暂时无法连接授权服务，请检查网络及服务是否运行') }
  const result=await response.json().catch(()=>null)
  if(!response.ok || !result) throw Error(result?.error || (path==='open'?'登录链接失效，请从桌面端重新打开管理台':'服务未能处理请求，请重试'))
  return result
}
const admin=(path,body)=>post('admin/'+path,body)
const product=id=>data.products.find(p=>p.id===id)
const pname=id=>id ? product(id)?.name??'未知产品' : '通用码'
function options(list) {
  return list.map(p=>'<option value="'+escape(p.id)+'">'+escape(p.name)+' · '+labels[p.mode]+'</option>').join('')
}
function route() {
  const name=location.hash.slice(1)
  view=Object.hasOwn(titles,name)?name:'pack'
  for (const key of Object.keys(titles)) $(key).hidden=view!==key
  for (const a of all('nav a')) {
    if (a.hash==='#'+view) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  }
  $('title').textContent=titles[view][0]
  $('subtitle').textContent=titles[view][1]
  $('refresh').hidden=view==='pack'
  document.title=titles[view][0]+' · ScriptLatch'
  window.scrollTo({top:0})
}
window.addEventListener('hashchange',()=>{if(data){route();refresh()}})
async function load() {
  const current=++serial
  const next=await admin('state',{filter,page})
  if (serial!==current) return
  data=next
  const selected=$('product').value
  $('product').innerHTML=options(data.products)
  if (product(selected)) $('product').value=selected
  $('existing').hidden=!data.products.length
  $('count').hidden=!data.pending.length
  $('count').textContent=data.pending.length
  $('warning').hidden=true
  drawCodes()
  drawHistory()
  drawApprovals()
  paint()
}
async function refresh() {
  $('refresh').classList.add('loading')
  try {await load()} catch(err) {
    $('warning').hidden=false
    error('warning',err.message)
  } finally { $('refresh').classList.remove('loading') }
}
$('refresh').onclick=refresh

// File picking and packaging. Browser File objects stay on this device.
const actions={encrypt:'加密',external:'外置',exclude:'排除'}
const needsCheck=plan=>!!(plan.external.length || plan.exclude.length || plan.review.length)
let sourceFolder='',folderHost=false
let archive=null,disk=null,reading=false,readError='',inspectId=0
let scope='scripts'
const viewing=()=>files.length>0 && !files.some(f=>isEntry(f.path) && f.action!=='exclude')
function chooseScope(next) {
  if(busy || reading) return
  scope=next
  applyScope(files,next)
  $('file-scope').value=''
  filePage=0
  drawFiles()
  updatePack()
}
$('scope-all').onclick=()=>chooseScope('all')
$('scope-scripts').onclick=()=>chooseScope('scripts')
const host=window.chrome?.webview
window.addEventListener('scriptlatch-desktop',()=>{
  if(typeof host?.postMessageWithAdditionalObjects!=='function') return
  folderHost=true
  updatePack()
},{once:true})
function selection(folder,items,source) {
  if(!source) items=items.filter(f=>f.action!=='exclude')
  const meta=({file,path,action,zip})=>({path,action,size:file.size,modified:file.lastModified,crc:zip?.crc32})
  return {
    request:{folder,items:items.map(meta),archive:source?{...meta(source),standalone:source.standalone,prefix:source.prefix}:null},
    objects:source?[source.file]:items.map(f=>f.file)
  }
}
// Local paths come from WebView2 File objects only. No disk or ZIP metadata goes to the service.
function inspectDisk(folder,items,source) {
  if(!folderHost || !folder) return Promise.resolve(null)
  const {request,objects}=selection(folder,items,source)
  if(!objects.length) return Promise.resolve(null)
  const id=++inspectId
  return new Promise((resolve,reject)=>{
    function receive({data}) {
      if(data.type!=='inspected' || data.id!==id) return
      clearTimeout(timer)
      host.removeEventListener('message',receive)
      if(data.error) reject(Error(data.error))
      else resolve(data)
    }
    const fail=error=>receive({data:{type:'inspected',id,error}})
    const timer=setTimeout(()=>fail('目录检查超时，请确认文件已下载到本机后重新选择。'),45000)
    host.addEventListener('message',receive)
    try {host.postMessageWithAdditionalObjects('inspect:'+id+'\n'+JSON.stringify(request),objects)}
    catch {fail('无法读取本地项目，请使用「选择文件夹」或单独选择 ZIP。')}
  })
}
function setFiles(items,name,folder='',source=null,inspection=null) {
  if (busy) return
  archive?.reader.close()
  archive=source
  disk=inspection
  readError=''
  if(existing) setExisting(false)
  // Folder pickers strip the root directory from every path, including .ssh and .git.
  const privateRoot=!!name && defaultAction(name)==='exclude'
  sourceFolder=privateRoot?'':folder
  for (const f of items) {
    f.privateRoot=privateRoot
    f.action=privateRoot?'exclude':f.action??defaultAction(f.path)
  }
  if(!items.length || scope==='custom') scope='scripts'
  if(items.length && !items.some(f=>isEntry(f.path) && f.action==='encrypt')) scope='all'
  applyScope(items,scope)
  const order=Object.keys(actions)
  files=items.sort((a,b)=>order.indexOf(a.action)-order.indexOf(b.action)||a.path.localeCompare(b.path,'zh-CN'))
  // An individually selected private file must never supply the default product name.
  if (!name || privateRoot) {
    const entries=files.filter(f=>f.action==='encrypt' && isEntry(f.path))
    name=entries.length===1?entries[0].path.split('/').pop():viewing()?'资料包':'未命名项目'
  }
  $('folder-name').textContent=name
  $('source-note').hidden=!source
  $('source-note').textContent=source?'已导入 '+source.path+'。'+
    (source.omitted?'其余 '+source.omitted+' 个文件未加入交付。':'原 ZIP 不会随包交付。'):''
  $('use-originals').hidden=!source?.original
  $('use-originals').onclick=source?.original?()=>{
    scope='all'
    importProject(...source.original,true)
  }:null
  $('file-query').value=''
  $('file-scope').value=''
  filePage=0
  for (const id of ['sample','empty']) $(id).hidden=!!files.length
  for (const id of ['clear','selection']) $(id).hidden=!files.length
  $('name').value=files.length?name.replace(/\.(ps1|py|bat|cmd)$/i,'').slice(0,48):''
  $('entry').replaceChildren()
  drawFiles()
  updatePack()
  if(folderHost && sourceFolder && matchMedia('(min-width:761px)').matches &&
     $('build').getBoundingClientRect().bottom>innerHeight) {
    document.querySelector('.workspace').scrollIntoView({block:'start'})
    $('build').scrollIntoView({block:'nearest'})
  }
}
async function importProject(items,name,isFolder,raw=false) {
  if(busy || reading || !items.length) return
  reading=true
  $('pack').inert=true
  statusCheck('读取中','正在检查本地文件和 ZIP 索引…')
  let source
  try {
    if(items.length>10000) throw Error('项目超过 10000 个文件，请单独选择脚本或 ZIP。')
    const privateRoot=isFolder && defaultAction(name)==='exclude'
    const zip=!raw && !privateRoot && (scope==='scripts' || (!isFolder && items.length===1)) && archiveChoice(items)
    if(zip) {
      const stem=zip.file.name.slice(0,-4)
      if(!stem) throw Error('请给 ZIP 设置有效的文件名。')
      const folder=isFolder?name:stem
      source={...zip,standalone:!isFolder,omitted:items.length-1}
      if(items.length>1 || isFolder) source.original=[items,name,isFolder]
      // Check for online-only placeholders before the first archive read.
      await inspectDisk(folder,[],source)
      Object.assign(source,await readArchive(source.file))
      const info=await inspectDisk(folder,source.files,source)
      setFiles(source.files,source.prefix.slice(0,-1)||stem,folder,source,info)
    } else {
      const folder=isFolder && !privateRoot?name:''
      for(const f of items) f.action=defaultAction(f.path)
      const info=await inspectDisk(folder,items,null)
      setFiles(items,name,folder,null,info)
    }
  } catch(err) {
    if(source!==archive) await source?.reader?.close()
    setFiles([],'')
    readError=err.message
  } finally {
    reading=false
    $('pack').inert=false
    updatePack()
  }
}
function fromPick(list,folder) {
  const items=Array.from(list)
  if(!items.length) return
  const title=folder?items[0].webkitRelativePath.split('/')[0]:null
  return importProject(items.map(file=>{
    const path=folder?file.webkitRelativePath.split('/').slice(1).join('/'):file.name
    return {file,path}
  }),title,folder)
}
for (const [button,id] of [['files','source'],['folder','tree']]) {
  $(button).onclick=()=>$(id).click()
  $(id).onchange=()=>{
    fromPick($(id).files,id==='tree')
    $(id).value=''
  }
}
$('clear').onclick=()=>{if(!busy)setFiles([],'')}
$('sample').onclick=()=>{
  const file=new File(['@echo off\r\necho ScriptLatch demo completed.\r\nexit /b 0\r\n'],'demo.cmd')
  setFiles([{path:file.name,file}],'示例工具')
}
async function unpackDrop(entry,prefix,items) {
  if (items.length>10000) throw Error('项目超过 10000 个文件，请单独选择脚本')
  if (entry.isFile) {
    const file=await new Promise((ok,no)=>entry.file(ok,no))
    const path=prefix+file.name
    items.push({file,path})
  } else if(entry.isDirectory) {
    const reader=entry.createReader()
    while (true) {
      const entries=await new Promise((ok,no)=>reader.readEntries(ok,no))
      if(!entries.length) break
      for (const sub of entries) await unpackDrop(sub,prefix+entry.name+'/',items)
    }
  }
}
window.addEventListener('dragover',e=>e.preventDefault())
window.addEventListener('drop',e=>e.preventDefault())
$('empty').ondragover=e=>{e.preventDefault();$('empty').classList.add('drag')}
$('empty').ondragleave=e=>{if(!$('empty').contains(e.relatedTarget)) $('empty').classList.remove('drag')}
$('empty').ondrop=async e=>{
  e.preventDefault()
  $('empty').classList.remove('drag')
  if(busy) return
  try {
    const roots=Array.from(e.dataTransfer.items,item=>item.webkitGetAsEntry?.()).filter(Boolean)
    if(!roots.length) return fromPick(e.dataTransfer.files,false)
    const items=[]
    for(const node of roots) await unpackDrop(node,'',items)
    const folder=roots.length===1 && roots[0].isDirectory
    if(folder) {
      for (const f of items) f.path=f.path.slice(roots[0].name.length+1)
    }
    if(!items.length) throw Error('目录中没有文件')
    await importProject(items,folder?roots[0].name:null,folder)
  } catch(err) {
    readError=err.name==='Error'?err.message:'请先将文件下载到本机，再用「选择文件夹」重试。'
    updatePack()
  }
}
function pager(node,index,more,change) {
  node.replaceChildren()
  if (!index && !more) return
  node.innerHTML='<button class="text prev">上一页</button><small>第 '+(index+1)+' 页</small><button class="text next">下一页</button>'
  node.firstChild.disabled=!index
  node.lastChild.disabled=!more
  node.firstChild.onclick=()=>change(index-1)
  node.lastChild.onclick=()=>change(index+1)
}
function drawFiles() {
  const filter=$('file-query').value.trim().toLowerCase()
  const scope=$('file-scope').value
  const shown=files.map((f,i)=>({...f,i})).filter(f=>(!scope || scope===f.action) && f.path.toLowerCase().includes(filter))
  filePage=Math.min(filePage,Math.max(0,Math.ceil(shown.length/60)-1))
  $('file-list').innerHTML=shown.slice(filePage*60,(filePage+1)*60).map(f=>
    '<label class="file">'+icon(isScript(f.path)?'file-code-2':'file')+
    '<span>'+escape(f.path)+'</span><small>'+size(f.file.size)+'</small>'+
    '<select data-index="'+f.i+'" aria-label="'+escape(f.path)+' 的交付方式">'+
    Object.entries(actions).map(([key,title])=>'<option value="'+key+'"'+(key===f.action?' selected':'')+'>'+title+'</option>').join('')+
    '</select></label>').join('')||'<p>没有符合条件的文件</p>'
  $('file-list').scrollTop=0
  pager($('files-pager'),filePage,shown.length>(filePage+1)*60,i=>{filePage=i;drawFiles()})
  paint()
}
$('file-query').oninput=$('file-scope').onchange=()=>{filePage=0;drawFiles()}
$('file-list').onchange=e=>{
  files[Number(e.target.dataset.index)].action=e.target.value
  scope='custom'
  if ($('file-scope').value) drawFiles()
  updatePack()
}
function outputName() {
  const name=existing?product($('product').value)?.name:$('name').value.trim()
  let filename=(name||'').replace(/[<>:"/\\|?*]/g,'_').replace(/[. ]+$/g,'').replace(/\.exe$/i,'')
  if(!filename) return ''
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(filename)) filename+='-启动'
  const names=new Set(files.filter(f=>f.action!=='exclude').map(f=>f.path.split('/')[0].toLowerCase()))
  while (names.has(filename.toLowerCase()+'.exe') || names.has(filename.toLowerCase()+'.sldata')) filename+='-启动'
  return filename+'.exe'
}
function statusCheck(title,info,kind='ready') {
  $('preflight').hidden=!title
  $('preflight').dataset.kind=kind
  $('check-title').textContent=title
  $('check-info').textContent=info
}
function updatePack() {
  const entry=$('entry').value
  const plan=planFiles(files)
  const view=viewing()
  const unavailable=view?plan.encrypt.filter(f=>!isViewable(f.path) || !f.file.size):[]
  $('scope-label').textContent=scope==='custom'?'自定义':'加密范围'
  $('scope-scripts').setAttribute('aria-pressed',String(scope==='scripts'))
  $('scope-all').setAttribute('aria-pressed',String(scope==='all'))
  $('scope-scripts').disabled=view
  $('drop-tip').textContent=scope==='all'?'加密所有未排除项。文件夹内的 ZIP 将作为普通文件保留。':
    '识别入口脚本。PDF 和图片可打包为受限查看资料。'
  $('summary').textContent=Object.keys(actions).map(key=>actions[key]+' '+plan[key].length+' 项').join(' · ')
  $('folder-title').textContent=plan.review.length?'有 '+plan.review.length+' 项需要核对':'文件在本地加密'
  $('folder-title').classList.toggle('error',!!plan.review.length)
  $('folder-tip').textContent=plan.review.length?'交付内容包含外置脚本或可能含隐私的文件。请确认用途，或改为排除。':
    (view?'只在内置窗口查看，不导出文件。可见授权水印不能阻止拍照。':
      '本地加密，外置文件为明文。'+(plan.encrypt.length>1?' 持久输出请写入 SCRIPTLATCH_ROOT。':''))+
    (plan.exclude.length?' 排除项不会交付。':'')
  const entries=plan.encrypt.filter(f=>isEntry(f.path)).map(f=>f.path)
  const best=recommend(entries)
  $('entry').replaceChildren(...entries.map(path=>new Option(path===best && entries.length>1?'推荐 · '+path:path,path)))
  $('entry-label').textContent=view?'打开方式':'入口脚本'
  if (!entries.length) $('entry').add(new Option(view?'受限查看 · 不运行脚本':'请先选择脚本',''))
  if (entries.length>1) {
    $('entry').add(new Option('请选择一个入口脚本',''),0)
    $('entry').value=''
  }
  $('entry').value=entries.includes(entry)?entry:best
  $('entry').disabled=!entries.length
  $('entry-tip').hidden=!view && (entries.length<2 || !best)
  $('entry-tip').textContent=view?'支持 '+viewTypes+'。'+(unavailable.length?unavailable.length+' 项无法查看，不会导出。':''):
    $('entry').value===best?'已推荐启动入口，可下拉改选。':'已手动选择入口。'
  if(existing) for(const input of all('#modes input')) input.checked=input.value===product($('product').value).mode
  $('once-label').textContent=view?'一次查看':'一次安装'
  $('offline-label').textContent=view?'本机离线':'永久离线'
  $('mode-tip').textContent=view?(mode()==='once'?'首次显示后可在本窗口连续查看，关闭后需要新码':'首次联网激活，当前 Windows 用户可反复离线查看'):
    mode()==='once'?'成功后原码失效，安装失败可在原机重试':'首次联网激活，当前 Windows 用户可反复离线运行'
  const filename=outputName()
  $('filename').textContent=filename?filename+(plan.sidecar?' + .sldata':''):'等待选择文件'
  $('size').textContent=files.length?'加密 '+size(plan.protectedBytes):''
  const problem=readError || diagnose(files,$('entry').value,filename,{view,stream:true})
  const lowSpace=disk && disk.free<plan.externalBytes+plan.dataBytes
  if(problem) statusCheck('需要处理',problem,'blocked')
  else if(!files.length) statusCheck('','')
  else if(lowSpace) statusCheck('空间不足','需至少 '+size(plan.externalBytes+plan.dataBytes)+'，本盘仅余 '+size(disk.free)+'。请换盘保存。','review')
  else if(plan.review.length) statusCheck('需要核对',plan.review.length+' 项可能包含源码或隐私信息。','review')
  else if(unavailable.length) statusCheck('部分不支持',unavailable.length+' 项将加密但无法查看，可在清单中排除。','review')
  else if(plan.sidecar) statusCheck('分块加密','请一起发送 EXE 和 .sldata 加密数据文件。'+(plan.external.length?'另有明文外置文件。':''))
  else statusCheck('可打包',(disk?.cloud?'同步目录已就绪 · ':'')+'加密 '+size(plan.protectedBytes)+' · 外置 '+size(plan.externalBytes))
  $('build').disabled=busy || reading || !files.length || !!problem
  const canDeliver=folderHost && !!sourceFolder
  $('folder-output').hidden=!canDeliver
  $('build-folder').disabled=!canDeliver || $('build').disabled || !!lowSpace
  $('build').classList.toggle('primary',!canDeliver)
  if(canDeliver) {
    $('folder-destination').textContent=(archive?.standalone?'在 ZIP 旁':'在原目录旁')+'新建「'+sourceFolder+'_交付」，同名自动编号。'+
      (plan.external.length?'明文复制 '+plan.external.length+' 项，约 '+size(plan.externalBytes)+'。':'原文件保持不变。')+
      (disk?.cloud?'输出也会位于同步目录。':'')
  }
  if (!busy) $('build-label').textContent=plan.sidecar?'打包并保存交付 ZIP':canDeliver && plan.external.length?'生成 EXE，可另存 ZIP':
    needsCheck(plan)?'检查并打包':'打包并下载 EXE'
  error('pack-error','')
}
function setExisting(enabled) {
  existing=enabled
  $('existing').textContent=existing?'新建产品':'选择已有产品'
  $('name').hidden=existing
  $('product').hidden=!existing
  $('product-label').textContent=existing?'已有产品':'产品名称'
  $('product-label').htmlFor=existing?'product':'name'
  for (const input of all('#modes input')) input.disabled=existing
  updatePack()
}
$('existing').onclick=()=>setExisting(!existing)
$('name').oninput=$('product').onchange=$('modes').onchange=$('entry').onchange=updatePack
function download(blob,name) {
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),60000)
}
$('build').onclick=()=>preparePackage('')
$('build-folder').onclick=()=>{if(folderHost && sourceFolder) preparePackage(sourceFolder)}
function preparePackage(folder) {
  if (busy || reading || !outputName()) return
  // Keep all outputs tied to the selection the author reviewed, including delayed ZIP saves.
  const job={folder,sourceFolder,archive,files:files.map(f=>({...f})),entry:$('entry').value,filename:outputName(),view:viewing(),
    product:existing?$('product').value:null,name:$('name').value.trim(),mode:mode()}
  try {
    const plan=validate(job.files,job.entry,{view:job.view,stream:true})
    const unsupported=job.view?plan.encrypt.filter(f=>!isViewable(f.path) || !f.file.size):[]
    const needsReview=plan.review.length>0
    // Re-importing a project may reuse its name. Never bind to a product silently.
    const match=folder && !job.product && data.products.find(p=>p.name.toLowerCase()===job.name.toLowerCase())
    if (match && match.mode!==job.mode) throw Error('已有同名产品使用「'+labels[match.mode]+'」。请改名，或选择已有产品。')
    const review=unsupported.length || (folder?(needsReview || match):(plan.sidecar || needsCheck(plan)))
    if (!review) return buildPackage(job,plan)
    const group=(key,title,bytes)=>'<details class="check-group" id="check-'+key+'"'+
      (key==='external' && plan.external.length?' open':'')+'><summary>'+title+' · '+plan[key].length+
      ' 项'+(bytes===undefined?'':' · '+size(bytes))+'</summary><div class="paths"></div></details>'
    modal('交付前检查','<h3>'+escape(job.filename)+'</h3>'+
      '<p>'+(job.view?(job.mode==='once'?'一次查看':'本机离线查看')+' · 不运行脚本':labels[job.mode]+' · 入口 '+escape(job.entry))+'</p>'+
      (unsupported.length?'<div id="viewer-tip" class="review">以下文件将加密，但不支持查看或导出。<div class="paths">'+escape(unsupported.map(f=>f.path).join('\n'))+'</div></div>':'')+
      (match?'<p id="reuse-product">发现同名产品「'+escape(match.name)+'」。确认后会为该产品生成新包，旧交付目录保持不变。</p>':'')+
      (local?'<div class="note">仅供本机测试。异地交付前请在自己的服务器重新打包。</div>':'')+
      '<div class="check-groups">'+group('encrypt',plan.sidecar?'加密到 .sldata':'加密到 EXE',plan.protectedBytes)+
      (plan.external.length?group('external','明文外置',plan.externalBytes):'')+
      (plan.exclude.length?group('exclude','排除，不交付'):'')+'</div>'+
      (plan.sidecar?'<p>请完整交付 EXE 和 .sldata，缺少任一文件都不能使用。'+(folder?'':'保存 ZIP 时请选择新文件名。')+'</p>':
        folder?'<p>仅复制明文外置项，原目录不变。</p>':
        plan.external.length?'<p>保存交付 ZIP 需要容纳全部外置文件、EXE 和归档开销。外置文件不压缩。</p>':'')+
      (needsReview?'<div class="review"><strong>以下文件可能包含源码或隐私信息</strong><div id="review-files" class="paths"></div>'+
        '<label class="confirm"><input id="confirmed" type="checkbox">已核对交付方式，确认可以发送这些文件</label></div>':'')+
      '<div class="actions"><button class="text" id="edit-files">返回调整</button>'+
      '<button class="btn primary" id="make-exe">'+(match?'沿用已有产品并生成':folder?'确认生成交付文件夹':plan.sidecar?'确认并保存交付 ZIP':'确认并生成 EXE')+'</button></div>')
    for(const key of Object.keys(actions)) {
      if(plan[key].length) $('check-'+key).lastChild.textContent=plan[key].map(f=>f.path).join('\n')
    }
    $('edit-files').onclick=close
    const confirm=$('make-exe')
    if (needsReview) {
      $('review-files').textContent=plan.review.map(f=>(f.action==='external'?'明文外置':'加密')+' · '+f.path).join('\n')
      confirm.disabled=true
      $('confirmed').onchange=()=>{confirm.disabled=!$('confirmed').checked}
    }
    confirm.onclick=()=>{
      if (busy || confirm.disabled) return
      confirm.disabled=true
      if(match) {
        job.product=match.id
        $('product').value=match.id
        setExisting(true)
      }
      if(!folder && !plan.sidecar) close()
      buildPackage(job,plan)
    }
  } catch(err) {error('pack-error',err.message)}
}
async function buildPackage(job,plan) {
  const {filename,entry}=job
  const rest=plan.external
  const zipped=plan.sidecar && !job.folder
  const suggestedName=filename.slice(0,-4)+'-交付.zip'
  let issueFor,sidecar,handle
  try {
    busy=true
    error('pack-error','')
    $('pack').inert=true
    if(job.folder || zipped) {
      modal(zipped?'保存交付 ZIP':'生成客户交付文件夹','<p id="copy-state" role="status">正在准备加密文件…</p>'+
        '<progress id="folder-progress" max="100" aria-label="交付进度"></progress>'+
        '<p>原文件保持不变，仅清单中的外置项以明文交付。</p><button class="btn wide" id="cancel-copy" disabled>取消生成</button>')
      $('close').disabled=true
    } else $('build-label').textContent='正在本地加密…'
    if(zipped && plan.dataBytes+plan.externalBytes+2*1024**2>128*1024**2) {
      if(!window.showSaveFilePicker) throw Error('大文件请用桌面交付文件夹，或在 Edge、Chrome 保存 ZIP。')
      handle=await window.showSaveFilePicker({suggestedName,types:[{description:'ZIP',accept:{'application/zip':['.zip']}}]})
      const target=await handle.getFile()
      if(target.size || [job.archive,...job.files].some(f=>f?.file.name?.toLowerCase()===target.name.toLowerCase()))
        throw Error('请选择新文件名，不能覆盖已有文件或原始 ZIP。')
    }
    const info=await inspectDisk(job.sourceFolder,job.files,job.archive)
    if(job.folder && info && info.free<plan.externalBytes+plan.dataBytes) throw Error('磁盘空间不足，请先释放空间或换盘保存。')
    const prepared=plan.sidecar?job.files:await prepareScripts(job.files)
    const response=await fetch('/launcher.bin')
    if(!response.ok) throw Error('无法读取启动器模板')
    const launcher=new Uint8Array(await response.arrayBuffer())
    if (!job.product) {
      const created=await admin('product',{name:job.name,mode:job.mode})
      data.products.unshift(created)
      $('product').innerHTML=options(data.products)
      $('existing').hidden=false
      job.product=created.id
      setExisting(true)
    }
    issueFor=job.product
    let route
    const output=await pack({files:prepared,entry,view:job.view,filename,onData:value=>{sidecar=value},server:location.origin,launcher,
      register:async ()=>{
        const registration=await admin('build',{product:issueFor})
        route=activationRoutes(location.origin,registration)
        return registration
      }})
    const addresses=route.direct?
      '<p>直连地址<br><span class="mono">'+escape(route.direct)+'</span></p>'+
      '<p>备用地址<br><span class="mono">'+escape(route.server)+'</span></p>':
      '<p>客户激活地址 <span class="mono">'+escape(route.server)+'</span></p>'
    const contents=(sidecar?'请保持 EXE 和 '+escape(sidecar.path)+' 在同一目录。':'')+
      (job.view?'打开 EXE 后在内置窗口查看，授权水印不能防止截屏或拍照。':'')
    if(zipped) {
      const cancel=new AbortController()
      $('cancel-copy').disabled=false
      $('cancel-copy').onclick=()=>{cancel.abort();$('cancel-copy').disabled=true}
      let percent=-1
      const progress=ratio=>{
        const value=Math.min(99,Math.floor(ratio*100))
        if(value===percent) return
        percent=value
        $('folder-progress').value=value
        $('copy-state').textContent='正在加密并写入 ZIP · '+value+'%'
      }
      const writable=handle?await handle.createWritable():null
      const blob=await delivery({filename,output,files:rest,writable,data:sidecar,signal:cancel.signal,progress})
      if(!writable) download(blob,suggestedName)
      modal('交付 ZIP 已生成','<h3>'+escape(handle?.name||suggestedName)+'</h3><p>'+
        (writable?'':'请确认下载完成。')+'客户使用前需完整解压。'+contents+'</p>'+addresses+
        (local?'<div class="note">本机测试包仅可在本机激活。</div>':'')+
        '<button class="btn primary wide" id="for-product">生成该产品授权码</button>')
      $('for-product').onclick=()=>issue(issueFor)
      refresh()
      return
    }
    if(job.folder) {
      const result=await deliverFolder(output,launcher.length,job,sidecar)
      modal('客户交付文件夹已生成','<h3 id="folder-result"></h3>'+
        '<p>位置在'+(job.archive?.standalone?'原 ZIP':'原文件夹')+'旁。已生成 '+escape(filename)+'，独立复制 '+rest.length+' 个外置文件，排除 '+plan.exclude.length+' 项。</p>'+
        '<p>'+contents+'</p>'+addresses+
        (local?'<div class="note">本机测试包仅可在本机激活。请连接自己的服务器重新打包后再发给客户。</div>':
          '<p>请发送整个交付文件夹，授权码单独发送。</p>')+
        '<div class="actions"><button class="btn" id="open-folder">'+icon('folder-open')+'打开文件夹</button>'+
        '<button class="btn primary" id="for-product">生成该产品授权码'+icon('arrow-right')+'</button></div>')
      $('folder-result').textContent=result
      $('open-folder').onclick=()=>host.postMessage('open-folder')
      $('for-product').onclick=()=>issue(issueFor)
      refresh()
      return
    }
    download(output,filename)
    modal('EXE 已生成','<h3>'+escape(filename)+' · '+size(output.size)+'</h3><p>已请求浏览器下载，请在下载列表中确认。</p>'+
      addresses+
      (plan.exclude.length?'<p>已排除 '+plan.exclude.length+' 项，不会进入交付文件。</p>':'')+
      (rest.length?'<p>保留 '+rest.length+' 个外置文件的相对路径，与 EXE 一起交付。不要附上已保护的原始脚本。</p>':'<p>交付时只需提供生成的 EXE，并单独发送授权码。'+(job.view?contents:'目标电脑需有对应解释器。')+'</p>')+
      (local?'<div class="note">仅限本机激活。异地使用前请部署服务并在云端重新打包。</div>':'')+
      (rest.length?'<details id="external"><summary>查看明文交付清单 · '+rest.length+' 项</summary><div id="external-list"></div></details>'+
        '<p id="zip-tip">ZIP 包含生成的 EXE 和清单中的全部明文文件。</p><button class="btn wide" id="zip">保存交付 ZIP · 约 '+size(output.size+plan.externalBytes)+'</button>':'')+
      '<div class="actions">'+(rest.length?'<button class="text" id="manifest">下载外置清单</button>':'')+
      '<button class="btn primary" id="for-product">生成该产品授权码'+icon('arrow-right')+'</button></div>')
    if(rest.length) {
      $('manifest').onclick=()=>download(new Blob(['\ufeff'+rest.map(f=>f.path).join('\r\n')],{type:'text/plain'}),'外置文件清单.txt')
      $('external-list').textContent=rest.map(f=>f.path).join('\n')
      bind('zip',()=>saveZip(filename,output,plan))
    }
    $('for-product').onclick=()=>issue(issueFor)
    refresh()
  } catch(err) {
    if(job.folder || zipped) {
      modal(zipped?'未生成交付 ZIP':'未生成交付文件夹','<p>'+escape(err.name==='AbortError'?'已取消，可重新生成。':err.message)+'</p><button id="return-pack" class="btn wide">返回工作台</button>')
      $('return-pack').onclick=close
    } else error('pack-error',err.message)
  }
  finally {
    sidecar?.key.fill(0)
    busy=false
    $('close').disabled=false
    $('pack').inert=false
    const message=$('pack-error').textContent
    updatePack()
    if(message) error('pack-error',message)
  }
}

// The native side gets disk-backed File objects, never a caller-supplied destination.
// Large sources stay on disk. Only the encrypted trailer, file metadata and
// the fresh sidecar key (if needed) go to the local host, never to the service.
async function deliverFolder(output,offset,{folder,filename,files,archive},sidecar) {
  const trailer=await new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.onerror=()=>reject(Error('无法读取已加密的安装包'))
    reader.readAsDataURL(output.slice(offset))
  })
  const {request,objects}=selection(folder,files,archive)
  if(sidecar) request.dataKey=btoa(String.fromCharCode(...sidecar.key))
  const status=$('copy-state'), cancel=$('cancel-copy')
  status.textContent='正在核对目录和可用空间…'
  return new Promise((resolve,reject)=>{
    function receive({data}) {
      if(data.type==='progress') {
        $('folder-progress').value=data.percent
        if(!cancel.disabled) status.textContent=(sidecar?'正在加密并写入交付目录':'正在复制外置资源')+' · '+data.percent+'%'
        return
      }
      if(data.type!=='delivery') return
      host.removeEventListener('message',receive)
      if(data.folder) resolve(data.folder)
      else reject(Error(data.error))
    }
    host.addEventListener('message',receive)
    cancel.disabled=false
    cancel.onclick=()=>{
      cancel.disabled=true
      status.textContent='正在取消并清理临时文件…'
      host.postMessage('cancel-folder')
    }
    try {host.postMessageWithAdditionalObjects(JSON.stringify({...request,filename})+'\n'+trailer,objects)}
    catch {receive({data:{type:'delivery',error:'无法读取文件夹，请重新选择单个本地文件夹。'}})}
  })
}

async function saveZip(filename,output,plan) {
  const suggestedName=filename.slice(0,-4)+'-交付.zip'
  const total=output.size+plan.externalBytes
  const cancel=new AbortController()
  writing=cancel
  $('for-product').disabled=$('manifest').disabled=true
  try {
    let writable
    if (total>128*1024**2) {
      if(!window.showSaveFilePicker) throw Error('大包请在桌面版 Edge 或 Chrome 中保存')
      const handle=await window.showSaveFilePicker({suggestedName,types:[{description:'ZIP',accept:{'application/zip':['.zip']}}]})
      cancel.signal.throwIfAborted()
      writable=await handle.createWritable()
    }
    let percent=-1
    const progress=ratio=>{
      const current=Math.floor(100*ratio)
      if (current!==percent) $('zip').textContent='本地写入 '+current+'% · 点右上角取消'
      percent=current
    }
    const blob=await delivery({filename,output,files:plan.external,writable,progress,signal:cancel.signal})
    if(!writable) download(blob,suggestedName)
    $('zip').textContent=writable?'ZIP 已保存':'ZIP 已生成，请确认下载'
  } catch(err) {
    $('zip').textContent='重新保存交付 ZIP'
    if (err.name!=='AbortError') throw err
  } finally {
    writing=null
    $('for-product').disabled=$('manifest').disabled=false
  }
}

// Administration
function showCodes(codes,title) {
  modal(title,'<p>请单独发送授权码。每个码只允许一台设备首次领取。</p><div class="tokens" id="tokens">'+
    codes.map(escape).join('\n')+'</div><div class="actions"><button class="btn" id="save-codes">导出 TXT</button>'+
    '<button id="copy" class="btn primary">'+icon('copy')+'复制'+(codes.length>1?'全部':'授权码')+'</button></div>')
  bind('copy',async ()=>{
    await navigator.clipboard.writeText(codes.join('\n'))
    $('copy').textContent='已复制'
  })
  $('save-codes').onclick=()=>download(new Blob([codes.join('\r\n')],{type:'text/plain'}),'ScriptLatch-授权码.txt')
}
function issue(id='') {
  modal('生成授权码','<label class="field">适用产品<select id="scope"><option value="">通用码 · 不限产品</option>'+
    options(data.products)+'</select></label><label class="field" id="issue-mode">授权模式<select id="kind"><option value="once">一次授权</option><option value="offline">永久离线</option></select></label>'+
    '<div id="scope-tip" class="note"></div><label class="field">数量<input type="number" id="amount" value="1" min="1" max="30" inputmode="numeric"></label>'+
    '<label class="field">备注（选填）<input id="note" maxlength="60" placeholder="仅管理端可见"></label>'+
    '<button class="btn primary wide" id="submit-issue">确认生成</button>')
  $('scope').value=id
  $('scope').onchange=()=>{
    const p=product($('scope').value)
    $('issue-mode').hidden=!!p
    $('scope-tip').textContent=p?'仅限该产品使用 · '+labels[p.mode]:'该模式下任一产品均可领取，首次使用锁定产品和设备，不能跨产品重复使用。'
  }
  $('scope').onchange()
  bind('submit-issue',async ()=>{
    const {codes}=await admin('issue',{product:$('scope').value||null,mode:$('kind').value,
      count:Number($('amount').value),note:$('note').value.trim()})
    showCodes(codes,'已生成 '+codes.length+' 个授权码')
    filter=$('filter').value=''
    page=0
    await refresh()
  })
}
$('issue').onclick=()=>issue()

const blank=(symbol,title,message)=>'<div class="blank">'+icon(symbol)+'<strong>'+title+'</strong><p>'+message+'</p></div>'
function table(headers,rows) {
  return '<table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map((v,i)=>'<td data-label="'+headers[i]+'">'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
}
function drawCodes() {
  const n=name=>data.stats[name]??0
  const metrics=[['key-round','未使用',n('new')],['clock-3','进行中 / 可重试',n('running')+n('retry')],
    ['check-check','已使用',n('done')],['monitor','已永久激活',n('active')]]
  $('stats').innerHTML=metrics.map(([ico,label,count])=>'<div class="card metric">'+icon(ico)+
    '<div><span>'+label+'</span><strong>'+count+'</strong></div></div>').join('')
  $('licenses').innerHTML=data.licenses.length?table(['授权码尾号','产品 / 模式','状态','设备标识','备注','更新日期','操作'],data.licenses.map(l=>[
    '<span class="mono">•••• '+escape(l.tail)+'</span>',
    '<strong>'+escape(pname(l.product))+'</strong><small>'+labels[l.mode]+'</small>',tag(l.state),
    '<code>'+escape(l.device||'—')+'</code>',escape(l.note||'—'),date(l.updated),
    ['new','retry','running'].includes(l.state)?'<button class="text" data-code="'+escape(l.id)+'">'+icon('key-round')+'查看</button>':''
  ])):blank('key-round',filter?'没有找到匹配的授权':'还没有授权码',filter?'请调整搜索条件':'点击右上角生成授权码')
  pager($('pages'),page,data.more,i=>{page=i;refresh()})
}
$('licenses').onclick=async e=>{
  const button=e.target.closest('[data-code]')
  if (!button) return
  try {
    const {code}=await admin('code',{id:button.dataset.code})
    showCodes([code],'查看授权码')
  } catch(err) {toast(err.message)}
}
$('lookup').onsubmit=e=>{
  e.preventDefault()
  filter=$('filter').value.trim()
  page=0
  refresh()
}
$('filter').onsearch=()=>{if(!$('filter').value){filter='';page=0;refresh()}}
function drawHistory() {
  $('history').innerHTML=data.events.length?table(['时间','操作','产品','尾号','设备标识','退出码'],data.events.map(e=>[
    date(e.at),tag(e.action),escape(pname(e.product)),escape(e.tail),'<code>'+escape(e.device||'—')+'</code>',e.exit??'—'
  ])):blank('history','还没有操作记录','完成发码或激活后，记录会显示在这里')
}
function drawApprovals() {
  $('review').innerHTML=data.pending.map(req=>{
    const l=req.original
    return '<div class="request"><div><strong>'+escape(pname(l.product))+' · '+escape(l.tail)+'</strong> '+tag(l.state)+
      '<p>申请 '+escape(req.id.slice(0,8))+' · '+date(req.created)+'<br>原设备 '+escape(l.bound)+' → 申请设备 '+escape(req.device)+
      '</p><p>说明 · '+escape(req.reason||'未填写')+'</p><small>内部备注 · '+escape(l.note||'未填写')+'</small></div>'+
      '<div class="actions"><button class="btn" data-reject="'+escape(req.id)+'">拒绝</button>'+
      '<button class="btn primary" data-approve="'+escape(req.id)+'">同意并换码</button></div></div>'
  }).join('')||blank('clipboard-check','没有待处理申请','客户从启动器提交重装申请后，可在这里处理')
}
$('review').onclick=e=>{
  const button=e.target.closest('[data-approve],[data-reject]')
  if (!button) return
  const approve=!!button.dataset.approve
  const id=button.dataset.approve||button.dataset.reject
  const req=data.pending.find(item=>item.id===id)
  const l=req.original
  modal(approve?'确认换发新码？':'拒绝此次申请？','<h3>'+escape(pname(l.product))+' · '+escape(l.tail)+'</h3><p>'+
    (approve?'请先核实申请人和安装结果。旧码将停止在线授权。已激活的离线许可无法远程收回。':'原授权记录保持不变。')+
    '</p><button class="btn primary wide" id="decision">'+(approve?'同意并换码':'确认拒绝')+'</button>')
  bind('decision',async ()=>{
    const result=await admin('decide',{id,approve})
    if (result.approved) showCodes([result.code],'已批准，请将新码发给申请人')
    else { close();toast('已拒绝申请') }
    await refresh()
  })
}

const repo='https://github.com/lia23nsc/ScriptLatch'
function serverInfo() {
  modal('服务信息','<p class="mono">'+escape(location.origin)+'</p><p>'+
    (local?'本机部署只接受本机连接。远程发码与手机审批需要部署独立的 HTTPS 服务。在云端管理台重新打包并生成新码，本机包不能直接迁移。':
    '当前连接自托管服务。首次激活和安装结果确认需要联网。本机离线许可一经签发无法远程撤回。')+
    '</p><p>自动化脚本和原厂资源只在浏览器本地处理。请妥善备份数据库和服务密钥。</p>'+
    '<a href="'+repo+'/blob/main/docs/deploy.md" target="_blank" rel="noopener">查看部署与备份说明 ↗</a>')
}
$('server').textContent=local?'本机版':'自托管'
$('server').onclick=$('deploy').onclick=serverInfo
$('local-tip').hidden=!local
$('help').onclick=()=>modal('如何交付','<ol><li>选择「仅加密脚本」或「全部加密」，也能逐项调整。切换范围不会恢复排除项。明文外置的安装资源仍可独立使用。</li>'+
  '<li>含 .py、.ps1、.bat 或 .cmd 时请选择入口。纯资料包只在内置窗口查看 '+viewTypes+'，其他格式不能查看或导出。授权水印可追溯，不能防止拍照。</li>'+
  '<li>加密内容超过 16 MiB 或 512 项时，需一起发送 EXE 和 .sldata。ZIP 交付请完整解压。</li>'+
  '<li>可直接拖入普通 ZIP。「仅加密脚本」下文件夹无入口且只有一个可导入的 ZIP 时，仅导入包内项目。要保留同级文件，请选择「改用原始文件清单」。</li>'+
  (folderHost?'<li>使用已下载到本机的文件夹或 ZIP，点击「生成客户交付文件夹」。旁边会新建独立副本，同名自动编号。请预留外置文件所需空间。</li>':'')+
  '<li>常见环境文件、密钥和日志默认排除。规则只检查路径，无法识别所有隐私。打包前请核对明文文件和排除项。</li>'+
  '<li>生成 EXE 后，可核对明文清单并保存交付 ZIP，也可以手动搭配原目录中的外置资源。客户需完整解压并装好对应解释器及依赖。</li>'+
  '<li>生成授权码，包和授权码分开发送。请勿发送管理员令牌、服务数据和原始脚本。</li>'+
  '<li>一次安装以入口返回 0 为成功。脚本执行时会有临时明文，不适合存放密码或长期密钥。</li></ol>'+
  '<div class="note">'+(local?'本机版只能在本机激活。请先部署云端再交付给他人。':'收到重装申请后，请核实申请人身份再换发新码。')+'</div>')
async function login(ticket) {
  $('sign-in').querySelector('button').disabled=true
  error('sign-error','')
  try {
    token=ticket?(await post('open',{ticket})).token:$('token').value.trim()
    await load()
    $('token').value=''
    $('login').hidden=true
    $('app').hidden=false
    route()
    updatePack()
  } catch(err) {
    token=''
    $('login').hidden=false
    error('sign-error',err.message)
  } finally { $('sign-in').querySelector('button').disabled=false }
}
$('sign-in').onsubmit=e=>{e.preventDefault();login()}
if(local) $('signin-tip').textContent='请在桌面端点击「打开管理台」自动登录，或在下方输入本机管理员令牌。'
paint()
if(location.hash.startsWith('#open=')) {
  const ticket=location.hash.slice(6)
  history.replaceState(null,'',location.pathname)
  $('login').hidden=true
  login(ticket)
}
