// Code generation and comparison adapted from bmpenuelas/workers-license-server.
// Device proofs adapted from zijinan/cloudflare-workers-d1-license-server.
// MIT notices in THIRD_PARTY.md. All key operations use Web Crypto or jose.
import { CompactSign, base64url, importJWK } from 'jose'

const enc = new TextEncoder()
export const b64 = base64url.encode
export const un64 = base64url.decode
export const sha = async value => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', value)))

async function mac(secret, label) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(label)))
}

export async function authorized(request, expected) {
  const actual = request.headers.get('Authorization')
  if (!expected || expected.length < 32 || !actual || actual.length !== 7 + expected.length) return false
  const a = await mac(actual, 'admin')
  const b = await mac('Bearer ' + expected, 'admin')
  let diff = 0
  for (let i=0; i<a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export const digest = (secret, code) => mac(secret, 'lookup:' + code.toUpperCase().replace(/[\s-]/g, '')).then(b64)
export const contentKey = (secret, build) => mac(secret, 'build:' + build)

export async function codeFor(secret, id) {
  // Reproducible by the administrator after a lost response. No plain codes in D1.
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  const bytes = await mac(secret, 'issue:' + id)
  const key = Array.from(bytes.subarray(0,20), byte => alphabet[byte % 32]).join('')
  return key.match(/.{4}/g).join('-')
}

export function publicKey(env) {
  const {x,y} = JSON.parse(env.SIGNING_JWK)
  return {x,y}
}

export async function deviceProof(envelope, operation) {
  try {
    const {payload,signature} = envelope
    const body = JSON.parse(new TextDecoder().decode(un64(payload)))
    if (body.op !== operation || !Number.isSafeInteger(body.time) ||
        Math.abs(Date.now() - body.time) > 300000) return null
    const raw = un64(body.pub)
    if (raw.length !== 65 || raw[0] !== 4 || b64(raw) !== body.pub ||
        un64(body.wrap).length !== 256 || b64(un64(body.wrap)) !== body.wrap) return null
    const pub = await crypto.subtle.importKey('raw', raw, {name:'ECDSA',namedCurve:'P-256'}, false, ['verify'])
    const valid = await crypto.subtle.verify({name:'ECDSA', hash:'SHA-256'}, pub, un64(signature), enc.encode(payload))
    if (!valid) return null
    const recipient = await crypto.subtle.importKey('jwk', {kty:'RSA',n:body.wrap,e:'AQAB'},
      {name:'RSA-OAEP',hash:'SHA-256'}, false, ['encrypt'])
    const device = await sha(enc.encode(body.pub + '.' + body.wrap))
    return {body,device,recipient}
  } catch {
    return null
  }
}

export async function permit(env, proof, product, mode) {
  const {build,attempt} = proof.body
  const key = await contentKey(env.KEY_SECRET, build)
  const sealed = await crypto.subtle.encrypt('RSA-OAEP', proof.recipient, key)
  const claims = {v:1, product, build, mode, attempt, device:proof.device, wrapped:b64(new Uint8Array(sealed))}
  const signing = await importJWK(JSON.parse(env.SIGNING_JWK), 'ES256')
  return new CompactSign(enc.encode(JSON.stringify(claims)))
    .setProtectedHeader({alg:'ES256',typ:'SL1'}).sign(signing)
}
