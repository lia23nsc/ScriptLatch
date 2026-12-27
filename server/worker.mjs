import {api,securityHeaders} from './api.mjs'

export default {
  async fetch(request,env) {
    const url=new URL(request.url)
    if (url.protocol!=='https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
      return new Response('HTTPS required',{status:403})
    }
    if (url.pathname.startsWith('/api/')) return api(request,env)
    const file=await env.ASSETS.fetch(request)
    const response=new Response(file.body,file)
    for (const [name,value] of Object.entries(securityHeaders)) response.headers.set(name,value)
    return response
  }
}
