import { describe, it, expect } from 'vitest'
import { buildOAuth1Header, rfc3986 } from './oauth1.js'

describe('oauth1', () => {
  it('percent-encodes per RFC 3986', () => {
    expect(rfc3986("a b!'()*~")).toBe('a%20b%21%27%28%29%2A~')
  })

  it('builds a deterministic HMAC-SHA1 header', () => {
    const args = ['POST', 'https://example.com/x', { a: 'b c' }, { consumerKey: 'ck', consumerSecret: 'cs', token: 't', tokenSecret: 'ts' }, {}, 'nonce', '1700000000'] as const
    const h1 = buildOAuth1Header(...args)
    expect(h1).toBe(buildOAuth1Header(...args))
    expect(h1).toContain('oauth_consumer_key="ck"')
    expect(h1).toContain('oauth_token="t"')
    expect(h1).toContain('oauth_signature_method="HMAC-SHA1"')
    expect(h1).toMatch(/oauth_signature="[^"]+"/)
  })

  it('changes the signature when a parameter changes', () => {
    const c = { consumerKey: 'ck', consumerSecret: 'cs' }
    const a = buildOAuth1Header('GET', 'https://e.com', { u: '1' }, c, {}, 'n', '1')
    const b = buildOAuth1Header('GET', 'https://e.com', { u: '2' }, c, {}, 'n', '1')
    expect(a).not.toBe(b)
  })
})
