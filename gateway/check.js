const byId = id => document.getElementById(id)
const service = byId('service'), result = byId('result'), note = byId('note'), button = byId('test')
function show(element, message, kind = '') {
  element.textContent = message
  element.className = kind
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    element.animate([{opacity:.25,transform:'translateY(2px)'},{opacity:1,transform:'translateY(0)'}],{duration:160})
}
const state = document.documentElement.dataset.worker
if (state === 'ready') show(service,'可访问','pass')
if (state === 'unavailable') show(service,'未连通','fail')
button.disabled = false
button.addEventListener('click', async () => {
  button.disabled = true
  show(result,'正在检查')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(),15000)
  const start = performance.now()
  try {
    const reply = await fetch('/api/client/claim',{method:'POST',headers:{'content-type':'application/json'},
      body:'{}',credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal})
    const body = await reply.json()
    if (reply.status === 403 && body.error === '设备验证失败，请检查系统时间') {
      show(service,'可访问','pass')
      show(result,'可访问 · '+Math.round(performance.now()-start)+' 毫秒','pass')
      show(note,'已收到预期的空请求响应。本次未使用激活码。')
    } else {
      show(result,'响应异常','fail')
      show(note,reply.status === 429 ? '请求过于频繁，请稍后再试。' : '暂时无法确认激活接口，请稍后再试。')
    }
  } catch {
    show(result,'未连通','fail')
    show(note,'请确认网络已连接，并在完成上网认证后重试。')
  } finally {
    clearTimeout(timer)
    button.textContent = '重新检查'
    button.disabled = false
  }
})
