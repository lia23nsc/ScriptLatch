import {createIcons,Package,KeyRound,ClipboardCheck,History,CircleHelp,LogOut,Plus,RefreshCw,
  Files,FlaskConical,RotateCcw,FileCode2,FolderOpen,ShieldCheck,Settings2,PackageCheck,
  Monitor,Download,ArrowUpRight,Search,X,File as FileIcon,ArrowRight,Copy,CheckCheck,Clock3} from 'lucide'
import {isEntry,isScript,pack,validate,delivery} from './pack.mjs'

const $=id=>document.getElementById(id)
const all=s=>Array.from(document.querySelectorAll(s))
const local=location.hostname==='127.0.0.1' || location.hostname==='localhost'
const labels={once:'一次安装',offline:'永久离线',new:'未使用',running:'安装中',retry:'可重试',done:'已使用',
  active:'已激活',replaced:'已替换',pending:'待审批',approved:'已同意',rejected:'已拒绝'}
const titles={
  pack:['打包工作台','选择需要保护的脚本，生成带授权验证的 Windows 启动程序'],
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
function setFiles(items,name) {
  if(existing) setExisting(false)
  files=items.sort((a,b)=>Number(b.protect)-Number(a.protect)||a.path.localeCompare(b.path,'zh-CN'))
  $('folder-name').textContent=name
  $('file-query').value=''
  filePage=0
  for (const id of ['sample','empty']) $(id).hidden=!!files.length
  for (const id of ['clear','selection']) $(id).hidden=!files.length
  $('name').value=files.length?name.replace(/\.(ps1|py|bat|cmd)$/i,'').slice(0,48):''
  $('entry').replaceChildren()
  drawFiles()
  updatePack()
  error('pack-error',files.length && !files.some(f=>isEntry(f.path))?'没有找到支持的入口脚本':'')
}
function fromPick(list,folder) {
  const items=Array.from(list)
  if(!items.length) return
  const title=folder?items[0].webkitRelativePath.split('/')[0]:items[0].name
  setFiles(items.map(file=>{
    const path=folder?file.webkitRelativePath.split('/').slice(1).join('/'):file.name
    return {file,path,protect:isScript(path)}
  }),title)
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
  setFiles([{path:file.name,file,protect:true}],'示例工具')
}
async function unpackDrop(entry,prefix,items) {
  if (items.length>10000) throw Error('项目超过 10000 个文件，请单独选择脚本')
  if (entry.isFile) {
    const file=await new Promise((ok,no)=>entry.file(ok,no))
    const path=prefix+file.name
    items.push({file,path,protect:isScript(path)})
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
    if(roots.length===1 && roots[0].isDirectory) {
      for (const f of items) f.path=f.path.slice(roots[0].name.length+1)
    }
    if(!items.length) throw Error('目录中没有文件')
    setFiles(items,roots[0].name)
  } catch(err) {error('pack-error',err.message)}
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
  const shown=files.map((f,i)=>({...f,i})).filter(f=>f.path.toLowerCase().includes(filter))
  $('file-list').innerHTML=shown.slice(filePage*60,(filePage+1)*60).map(f=>
    '<label class="file"><input type="checkbox" value="'+f.i+'" '+(f.protect?'checked':'')+
    '>'+icon(isScript(f.path)?'file-code-2':'file')+'<span>'+escape(f.path)+'</span><small>'+size(f.file.size)+'</small></label>').join('')||'<p>没有符合条件的文件</p>'
  $('file-list').scrollTop=0
  pager($('files-pager'),filePage,shown.length>(filePage+1)*60,i=>{filePage=i;drawFiles()})
  paint()
}
$('file-query').oninput=()=>{filePage=0;drawFiles()}
$('file-list').onchange=e=>{
  files[Number(e.target.value)].protect=e.target.checked
  updatePack()
}
function outputName() {
  const name=existing?product($('product').value)?.name:$('name').value.trim()
  let filename=(name||'').replace(/[<>:"/\\|?*]/g,'_').replace(/[. ]+$/g,'').replace(/\.exe$/i,'')
  if(!filename) return ''
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(filename)) filename+='-启动'
  while (files.some(f=>!f.protect && f.path.toLowerCase()===filename.toLowerCase()+'.exe')) filename+='-启动'
  return filename+'.exe'
}
function updatePack() {
  const entry=$('entry').value
  const selected=files.filter(f=>f.protect)
  const bytes=selected.reduce((sum,f)=>sum+f.file.size,0)
  $('summary').textContent='保护 '+selected.length+' 项 · 外置 '+(files.length-selected.length)+' 项'
  $('folder-tip').textContent=selected.length>1?
    '多个文件在临时项目目录中运行。持久输出请写入 SCRIPTLATCH_ROOT。未勾选的文件明文外置。':
    '仅勾选的文件会封装进 EXE，其他资源保留在外部，按原目录一起交付。'
  const entries=selected.filter(f=>isEntry(f.path)).map(f=>f.path)
  $('entry').replaceChildren(...entries.map(path=>new Option(path,path)))
  if (!entries.length) $('entry').add(new Option('请先选择脚本',''))
  if (entries.length>1) {
    $('entry').add(new Option('请选择一个入口脚本',''),0)
    $('entry').value=''
  }
  if (entries.includes(entry)) $('entry').value=entry
  $('entry').disabled=!entries.length
  if(existing) for(const input of all('#modes input')) input.checked=input.value===product($('product').value).mode
  $('mode-tip').textContent=mode()==='once'?'成功后原码失效，安装失败可在原机重试':'首次联网激活，当前 Windows 用户可反复离线运行'
  const filename=outputName()
  $('filename').textContent=filename||'等待选择文件'
  $('size').textContent=files.length?'保护内容 '+size(bytes):''
  $('build').disabled=busy || !filename || !$('entry').value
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
$('build').onclick=async ()=>{
  if (busy) return
  const filename=outputName()
  let issueFor
  try {
    validate(files,$('entry').value)
    busy=true
    $('pack').inert=true
    $('build').textContent='正在本地加密…'
    const response=await fetch('/launcher.bin')
    if(!response.ok) throw Error('无法读取启动器模板')
    const launcher=new Uint8Array(await response.arrayBuffer())
    if (!existing) {
      const created=await admin('product',{name:$('name').value.trim(),mode:mode()})
      data.products.unshift(created)
      $('product').innerHTML=options(data.products)
      $('existing').hidden=false
      setExisting(true)
    }
    issueFor=$('product').value
    let activation=location.origin
    const output=await pack({files,entry:$('entry').value,server:location.origin,launcher,
      register:async ()=>{
        const registration=await admin('build',{product:issueFor})
        activation=registration.activationOrigin??location.origin
        return registration
      }})
    download(output,filename)
    const rest=files.filter(f=>!f.protect)
    modal('EXE 已生成','<h3>'+escape(filename)+' · '+size(output.size)+'</h3><p>已请求浏览器下载，请在下载列表中确认。</p>'+
      '<p>客户激活地址 <span class="mono">'+escape(activation)+'</span></p>'+
      (rest.length?'<p>保留 '+rest.length+' 个外置文件的相对路径，与 EXE 一起交付。不要附上已保护的原始脚本。</p>':'<p>交付时只需提供生成的 EXE，并单独发送授权码。目标电脑需有对应解释器。</p>')+
      (local?'<div class="note">仅限本机激活。异地使用前请部署服务并在云端重新打包。</div>':'')+
      (rest.length?'<details id="external"><summary>查看明文交付清单 · '+rest.length+' 项</summary><div id="external-list"></div></details>'+
        '<p id="zip-tip"></p><button class="btn wide" id="zip">保存交付 ZIP · '+size(output.size+rest.reduce((s,f)=>s+f.file.size,0))+'</button>':'')+
      '<div class="actions">'+(rest.length?'<button class="text" id="manifest">下载外置清单</button>':'')+
      '<button class="btn primary" id="for-product">生成该产品授权码'+icon('arrow-right')+'</button></div>')
    if(rest.length) {
      $('manifest').onclick=()=>download(new Blob(['\ufeff'+rest.map(f=>f.path).join('\r\n')],{type:'text/plain'}),'外置文件清单.txt')
      const sensitive=rest.filter(f=>isScript(f.path) || /(^|\/)(\.git|\.env|\.dev\.vars|secrets\.json|__pycache__)([./]|$)|\.(pfx|pem|key|p12|pyc)$/i.test(f.path))
      $('external-list').textContent=rest.map(f=>f.path).join('\n')
      $('zip-tip').textContent='ZIP 包含生成的 EXE 和上面列出的全部明文文件。请先核对，避免误发私密文件。'
      if (sensitive.length) {
        $('zip-tip').className='error'
        $('zip-tip').textContent='有 '+sensitive.length+' 个外置文件可能包含源码或密钥，如 '+sensitive[0].path
        $('zip-tip').insertAdjacentHTML('afterend','<label class="confirm"><input id="confirmed" type="checkbox">确认这些文件可以明文交付</label>')
        $('zip').disabled=true
        $('confirmed').onchange=()=>{ $('zip').disabled=!$('confirmed').checked }
      }
      bind('zip',()=>saveZip(filename,output,files))
    }
    $('for-product').onclick=()=>issue(issueFor)
    refresh()
  } catch(err) { error('pack-error',err.message) }
  finally {
    busy=false
    $('pack').inert=false
    $('build').innerHTML=icon('download')+'打包并下载 EXE'
    $('build').disabled=false
    paint()
  }
}

async function saveZip(filename,output,snapshot) {
  const suggestedName=filename.slice(0,-4)+'-交付.zip'
  const total=output.size+snapshot.filter(f=>!f.protect).reduce((n,f)=>n+f.file.size,0)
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
    const blob=await delivery({filename,output,files:snapshot,writable,progress,signal:cancel.signal})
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
    options(data.products)+'</select></label><label class="field" id="issue-mode">授权模式<select id="kind"><option value="once">一次安装</option><option value="offline">永久离线</option></select></label>'+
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
  const metrics=[['key-round','未使用',n('new')],['clock-3','安装中 / 可重试',n('running')+n('retry')],
    ['check-check','已完成安装',n('done')],['monitor','已永久激活',n('active')]]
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
$('help').onclick=()=>modal('如何交付','<ol><li>选择项目文件夹并勾选要保护的文件，合计最多 16 MB。保留目录结构，指定一个 .py、.ps1、.bat 或 .cmd 入口。</li>'+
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
