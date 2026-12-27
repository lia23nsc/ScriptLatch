// ScriptLatch. AGPL-3.0-only. Only the three customer actions go upstream.
const upstream = 'https://issuer.invalid'
const paths = ['/api/client/claim', '/api/client/finish', '/api/client/reinstall']
export const config = {path: ['/', '/api/*']}

const headers = {'cache-control':'no-store', 'x-content-type-options':'nosniff', 'x-robots-tag':'noindex, nofollow'}
const json = (body, status) => Response.json(body, {status,headers})
const fail = (status, error) => json({error}, status)
const limited = async stream => {
  if (!stream) return null
  const reader = stream.getReader(), buf = new Uint8Array(16384)
  let length = 0
  while (true) {
    const {done,value} = await reader.read()
    if (done) return buf.subarray(0,length)
    if (length + value.length > buf.length) { await reader.cancel(); return null }
    buf.set(value,length)
    length += value.length
  }
}
const checkedJSON = async response => {
  if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null
  const bytes = await limited(response.body)
  return bytes && JSON.parse(new TextDecoder().decode(bytes))
}

async function health() {
  try {
    // GET on this POST-only endpoint proves the Worker is responding. No code or device is sent.
    const response = await fetch(upstream+paths[0], {redirect:'error',signal:AbortSignal.timeout(4500)})
    return response.status === 405 && (await checkedJSON(response))?.error === '仅接受 POST'
  } catch { return false }
}

export default async function activation(request, context) {
  const {pathname, origin, search} = new URL(request.url)
  if (pathname === '/' && request.method === 'GET') {
    const [page, ok] = await Promise.all([context.next(),health()])
    const html = (await page.text()).replace('data-worker="unknown"',ok?'data-worker="ready"':'data-worker="unavailable"')
    return new Response(html, {headers:{...headers,'content-type':'text/html; charset=utf-8',
      'content-security-policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'",
      'referrer-policy':'no-referrer'}})
  }
  if (pathname === '/' && request.method === 'HEAD') return context.next()
  if (!paths.includes(pathname) || search) return fail(404,'接口不存在')
  if (request.method !== 'POST') return fail(405,'仅接受 POST')
  const from = request.headers.get('origin')
  if ((from && from !== origin) || request.headers.has('authorization')) return fail(403,'来源不匹配')
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return fail(415,'请使用 JSON')
  if (Number(request.headers.get('content-length')) > 16384) return fail(413,'请求过大')
  if (!request.body) return fail(400,'请求为空')
  try {
    const body = await limited(request.body)
    if (!body) return fail(413,'请求过大')
    const reply = await fetch(upstream+pathname,{method:'POST', body,
      headers:{'content-type':'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)})
    const data = await checkedJSON(reply)
    if (reply.status >= 400 && reply.status < 500 && typeof data?.error === 'string') return fail(reply.status,data.error)
    if (reply.status === 200) {
      if (pathname === paths[0] && typeof data?.token === 'string') return json({token:data.token},200)
      if (pathname === paths[1] && ['done','retry'].includes(data?.state)) return json({state:data.state},200)
      if (pathname === paths[2] && typeof data?.id === 'string') return json({id:data.id},200)
    }
  } catch {}
  return fail(502,'暂时无法确认授权结果，请在原机重试')
}
