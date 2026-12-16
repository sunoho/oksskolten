import crypto from 'node:crypto'

/** RFC 3986 percent-encoding, as required by OAuth 1.0a */
export function rfc3986(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

export interface OAuth1Credentials {
  consumerKey: string
  consumerSecret: string
  token?: string
  tokenSecret?: string
}

/**
 * Build an OAuth 1.0a (HMAC-SHA1) Authorization header.
 * `params` are the request's query / form parameters; they take part in the signature.
 * `extra` are additional oauth_* params (oauth_callback, oauth_verifier).
 */
export function buildOAuth1Header(
  method: string,
  url: string,
  params: Record<string, string>,
  creds: OAuth1Credentials,
  extra: Record<string, string> = {},
  nonce: string = crypto.randomBytes(16).toString('hex'),
  timestamp: string = String(Math.floor(Date.now() / 1000)),
): string {
  const oauth: Record<string, string> = {
    oauth_consumer_key: creds.consumerKey,
    oauth_nonce: nonce,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: timestamp,
    oauth_version: '1.0',
    ...extra,
  }
  if (creds.token) oauth.oauth_token = creds.token

  const all = { ...params, ...oauth }
  const paramString = Object.keys(all)
    .map(k => [rfc3986(k), rfc3986(all[k])] as const)
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')

  const baseUrl = url.split('?')[0]
  const base = [method.toUpperCase(), rfc3986(baseUrl), rfc3986(paramString)].join('&')
  const key = `${rfc3986(creds.consumerSecret)}&${rfc3986(creds.tokenSecret ?? '')}`
  const signature = crypto.createHmac('sha1', key).update(base).digest('base64')

  const header = { ...oauth, oauth_signature: signature }
  return 'OAuth ' + Object.keys(header).sort().map(k => `${rfc3986(k)}="${rfc3986(header[k as keyof typeof header])}"`).join(', ')
}
