// Only the operator configures this origin. Never copy a request header or form value into a package.
export function activationOrigin(value) {
  if (value === undefined) return undefined
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null
  if (!url || url.protocol !== 'https:' || (value !== url.origin && value !== url.origin+'/')) {
    throw Error('ACTIVATION_ORIGIN 必须为不含路径、账号、参数或片段的 HTTPS 站点地址')
  }
  return url.origin
}

// The wizard records the exact pair after checking the Edge source and customer API.
// A legacy ACTIVATION_ORIGIN alone must never opt in or disclose a Worker address.
export function verifiedDirect(gateway,route) {
  if (typeof route!=='string' || typeof gateway!=='string') return
  const worker=route.split('|',1)[0]
  if (route!==worker+'|'+gateway || gateway.includes('--') ||
      !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.netlify\.app$/.test(gateway) ||
      !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(worker))
    return
  return worker
}
