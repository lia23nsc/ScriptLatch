// Only the operator configures this origin. Never copy a request header or form value into a package.
export function activationOrigin(value) {
  if (value === undefined) return undefined
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null
  if (!url || url.protocol !== 'https:' || (value !== url.origin && value !== url.origin+'/')) {
    throw Error('ACTIVATION_ORIGIN 必须为不含路径、账号、参数或片段的 HTTPS 站点地址')
  }
  return url.origin
}
