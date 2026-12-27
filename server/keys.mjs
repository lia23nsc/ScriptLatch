// Called during local initialization and by the self-hosting tool, never by browsers.
export async function newSecrets() {
  const pair = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
  const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
  return {
    ADMIN_TOKEN: random(), KEY_SECRET: random(),
    SIGNING_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey))
  }
}
