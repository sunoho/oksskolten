import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { deleteSetting, getSetting, upsertSetting } from './db.js'
import { requireAuth, getOrigin } from './auth.js'
import { TtlStore } from './lib/ttl-store.js'
import { parseOrBadRequest } from './lib/validation.js'
import { buildOAuth1Header, rfc3986 } from './lib/oauth1.js'

const REQUEST_TOKEN_URL = 'https://www.hatena.com/oauth/initiate'
const AUTHORIZE_URL = 'https://www.hatena.ne.jp/oauth/authorize'
const ACCESS_TOKEN_URL = 'https://www.hatena.com/oauth/token'
// Bookmark REST API. The first host is the current one; the second is the legacy host.
const BOOKMARK_API_HOSTS = ['https://bookmark.hatenaapis.com/rest/1', 'https://api.b.hatena.ne.jp/1']
const SCOPE = 'read_public,write_public,read_private,write_private'
const COUNT_API = 'https://bookmark.hatenaapis.com/count/entries'
const COUNT_TTL = 10 * 60_000
const COUNT_BATCH = 50
const PENDING_TTL = 600_000

const KEY = {
  consumerKey: 'hatena.consumer_key',
  consumerSecret: 'hatena.consumer_secret',
  token: 'hatena.access_token',
  tokenSecret: 'hatena.access_secret',
  user: 'hatena.user',
  private: 'hatena.private',
} as const

const countCache = new Map<string, { count: number; expires: number }>()
const pending = new TtlStore<{ tokenSecret: string }>(PENDING_TTL)

const ConfigBody = z.object({
  consumerKey: z.string().optional(),
  consumerSecret: z.string().optional(),
  private: z.boolean().optional(),
})
const ConnectBody = z.object({ origin: z.string().optional() })
const CountsQuery = z.object({ url: z.union([z.string(), z.array(z.string())]) })
const UrlQuery = z.object({ url: z.string().url() })
const BookmarkBody = z.object({ url: z.string().url(), comment: z.string().max(100).optional() })
const CallbackQuery = z.object({ oauth_token: z.string().optional(), oauth_verifier: z.string().optional(), denied: z.string().optional() })

function parseForm(text: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(text))
}

function consumer() {
  const consumerKey = getSetting(KEY.consumerKey)
  const consumerSecret = getSetting(KEY.consumerSecret)
  return consumerKey && consumerSecret ? { consumerKey, consumerSecret } : null
}

function accessCreds() {
  const c = consumer()
  const token = getSetting(KEY.token)
  const tokenSecret = getSetting(KEY.tokenSecret)
  return c && token && tokenSecret ? { ...c, token, tokenSecret } : null
}

function status() {
  return {
    configured: !!consumer(),
    connected: !!accessCreds(),
    user: getSetting(KEY.user) || null,
    private: getSetting(KEY.private) === '1',
  }
}

/** Signed call to the Hatena Bookmark REST API, with host fallback on network errors / non-JSON 404s. */
async function bookmarkApi(method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string>) {
  const creds = accessCreds()
  if (!creds) throw new Error('not connected')
  let lastError: unknown
  for (const host of BOOKMARK_API_HOSTS) {
    const url = `${host}${path}`
    const qs = new URLSearchParams(params).toString()
    const auth = buildOAuth1Header(method, url, params, creds)
    try {
      const res = await fetch(method === 'POST' ? url : (qs ? `${url}?${qs}` : url), {
        method,
        headers: {
          Authorization: auth,
          ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        },
        body: method === 'POST' ? qs : undefined,
        signal: AbortSignal.timeout(10_000),
      })
      const text = await res.text()
      const isJson = (res.headers.get('content-type') || '').includes('json')
      if (res.status === 404 && !isJson && host !== BOOKMARK_API_HOSTS[BOOKMARK_API_HOSTS.length - 1]) continue
      let body: unknown = null
      try { body = text ? JSON.parse(text) : null } catch { /* non-JSON body */ }
      return { status: res.status, body, text }
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Hatena API unreachable')
}

export async function hatenaRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/hatena/callback — public: Hatena redirects the browser here. Trust comes from the
  // single-use request token that only the server (after an authenticated /connect) has issued.
  app.get('/api/hatena/callback', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const q = CallbackQuery.parse(request.query)
    const entry = q.oauth_token ? pending.consume(q.oauth_token) : null
    if (!entry || !q.oauth_verifier || q.denied) {
      return reply.redirect('/settings/integration?hatena=error')
    }
    const c = consumer()
    if (!c) return reply.redirect('/settings/integration?hatena=error')
    try {
      const auth = buildOAuth1Header('POST', ACCESS_TOKEN_URL, {}, { ...c, token: q.oauth_token, tokenSecret: entry.tokenSecret }, { oauth_verifier: q.oauth_verifier })
      const res = await fetch(ACCESS_TOKEN_URL, { method: 'POST', headers: { Authorization: auth }, signal: AbortSignal.timeout(10_000) })
      if (!res.ok) return reply.redirect('/settings/integration?hatena=error')
      const data = parseForm(await res.text())
      if (!data.oauth_token || !data.oauth_token_secret) return reply.redirect('/settings/integration?hatena=error')
      upsertSetting(KEY.token, data.oauth_token)
      upsertSetting(KEY.tokenSecret, data.oauth_token_secret)
      upsertSetting(KEY.user, data.url_name || '')
      return reply.redirect('/settings/integration?hatena=ok')
    } catch {
      return reply.redirect('/settings/integration?hatena=error')
    }
  })

  app.get('/api/hatena/status', { preHandler: [requireAuth] }, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.send(status())
  })

  // Save consumer key / secret (secret is never returned)
  app.post('/api/hatena/config', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = parseOrBadRequest(ConfigBody, request.body, reply)
    if (!body) return
    const keyChanged = body.consumerKey !== undefined && body.consumerKey.trim() !== (getSetting(KEY.consumerKey) ?? '')
    if (body.private !== undefined) upsertSetting(KEY.private, body.private ? '1' : '0')
    if (body.consumerKey !== undefined) upsertSetting(KEY.consumerKey, body.consumerKey.trim())
    if (body.consumerSecret) upsertSetting(KEY.consumerSecret, body.consumerSecret.trim())
    // A different consumer invalidates the old access token
    if (keyChanged || body.consumerSecret) {
      deleteSetting(KEY.token); deleteSetting(KEY.tokenSecret); deleteSetting(KEY.user)
    }
    reply.send({ ok: true, ...status(), consumerKey: getSetting(KEY.consumerKey) || '' })
  })

  app.get('/api/hatena/config', { preHandler: [requireAuth] }, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.send({ ...status(), consumerKey: getSetting(KEY.consumerKey) || '' })
  })

  // Start the OAuth flow: returns the Hatena authorization URL
  app.post('/api/hatena/connect', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = parseOrBadRequest(ConnectBody, request.body, reply)
    if (!body) return
    const c = consumer()
    if (!c) return reply.status(400).send({ error: 'Consumer key / secret are not configured' })
    const origin = body.origin || getOrigin(request)
    const callback = `${origin}/api/hatena/callback`
    try {
      const params = { scope: SCOPE }
      const auth = buildOAuth1Header('POST', REQUEST_TOKEN_URL, params, c, { oauth_callback: callback })
      const res = await fetch(REQUEST_TOKEN_URL, {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `scope=${rfc3986(SCOPE)}`,
        signal: AbortSignal.timeout(10_000),
      })
      const text = await res.text()
      if (!res.ok) return reply.status(502).send({ error: `Hatena returned ${res.status}: ${text.slice(0, 200)}` })
      const data = parseForm(text)
      if (!data.oauth_token || !data.oauth_token_secret) return reply.status(502).send({ error: 'Invalid response from Hatena' })
      pending.set(data.oauth_token, { tokenSecret: data.oauth_token_secret })
      reply.send({ url: `${AUTHORIZE_URL}?oauth_token=${rfc3986(data.oauth_token)}`, callback })
    } catch (err) {
      reply.status(502).send({ error: err instanceof Error ? err.message : 'Hatena unreachable' })
    }
  })

  app.post('/api/hatena/disconnect', { preHandler: [requireAuth] }, async (_request, reply) => {
    deleteSetting(KEY.token); deleteSetting(KEY.tokenSecret); deleteSetting(KEY.user)
    reply.send({ ok: true, ...status() })
  })

  // Is this URL bookmarked by the connected user?
  app.get('/api/hatena/bookmark', { preHandler: [requireAuth] }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const q = parseOrBadRequest(UrlQuery, request.query, reply)
    if (!q) return
    if (!accessCreds()) return reply.send({ bookmarked: false, connected: false })
    try {
      const r = await bookmarkApi('GET', '/my/bookmark', { url: q.url })
      if (r.status === 404) return reply.send({ bookmarked: false, connected: true })
      if (r.status === 401 || r.status === 403) return reply.status(424).send({ error: 'Hatena authorization expired' })
      if (r.status >= 400) return reply.status(502).send({ error: `Hatena returned ${r.status}` })
      const b = (r.body ?? {}) as { comment?: string }
      reply.send({ bookmarked: true, connected: true, comment: b.comment ?? '' })
    } catch (err) {
      reply.status(502).send({ error: err instanceof Error ? err.message : 'Hatena unreachable' })
    }
  })

  app.post('/api/hatena/bookmark', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = parseOrBadRequest(BookmarkBody, request.body, reply)
    if (!body) return
    try {
      const params: Record<string, string> = { url: body.url }
      if (body.comment) params.comment = body.comment
      if (getSetting(KEY.private) === '1') params.private = '1'
      const r = await bookmarkApi('POST', '/my/bookmark', params)
      if (r.status === 401 || r.status === 403) return reply.status(424).send({ error: 'Hatena authorization expired' })
      if (r.status >= 400) return reply.status(502).send({ error: `Hatena returned ${r.status}` })
      reply.send({ ok: true, bookmarked: true, private: params.private === '1' })
    } catch (err) {
      reply.status(502).send({ error: err instanceof Error ? err.message : 'Hatena unreachable' })
    }
  })

  app.delete('/api/hatena/bookmark', { preHandler: [requireAuth] }, async (request, reply) => {
    const q = parseOrBadRequest(UrlQuery, request.query, reply)
    if (!q) return
    try {
      const r = await bookmarkApi('DELETE', '/my/bookmark', { url: q.url })
      if (r.status === 401 || r.status === 403) return reply.status(424).send({ error: 'Hatena authorization expired' })
      if (r.status >= 400 && r.status !== 404) return reply.status(502).send({ error: `Hatena returned ${r.status}` })
      reply.send({ ok: true, bookmarked: false })
    } catch (err) {
      reply.status(502).send({ error: err instanceof Error ? err.message : 'Hatena unreachable' })
    }
  })

  // Bookmark counts for up to many URLs (proxied + cached; the API takes 50 URLs per request)
  app.get('/api/hatena/counts', { preHandler: [requireAuth] }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const q = parseOrBadRequest(CountsQuery, request.query, reply)
    if (!q) return
    const urls = [...new Set(Array.isArray(q.url) ? q.url : [q.url])].slice(0, 200)
    const counts: Record<string, number> = {}
    const missing: string[] = []
    const now = Date.now()
    for (const u of urls) {
      const hit = countCache.get(u)
      if (hit && hit.expires > now) counts[u] = hit.count
      else missing.push(u)
    }
    try {
      for (let i = 0; i < missing.length; i += COUNT_BATCH) {
        const chunk = missing.slice(i, i + COUNT_BATCH)
        const qs = chunk.map(u => `url=${encodeURIComponent(u)}`).join('&')
        const res = await fetch(`${COUNT_API}?${qs}`, { signal: AbortSignal.timeout(10_000) })
        if (!res.ok) throw new Error(`Hatena returned ${res.status}`)
        const data = await res.json() as Record<string, number>
        for (const u of chunk) {
          const n = Number(data[u] ?? 0) || 0
          counts[u] = n
          countCache.set(u, { count: n, expires: now + COUNT_TTL })
        }
      }
      if (countCache.size > 5000) countCache.clear()
      reply.send({ counts })
    } catch (err) {
      reply.status(502).send({ error: err instanceof Error ? err.message : 'Hatena unreachable' })
    }
  })

  // Public bookmark comments of a URL (proxied: the Hatena endpoint sends no CORS headers)
  app.get('/api/hatena/comments', { preHandler: [requireAuth] }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const q = parseOrBadRequest(UrlQuery, request.query, reply)
    if (!q) return
    try {
      const res = await fetch(`https://b.hatena.ne.jp/entry/jsonlite/?url=${encodeURIComponent(q.url)}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) return reply.status(502).send({ error: `Hatena returned ${res.status}` })
      const data = await res.json() as null | {
        count?: number; entry_url?: string; title?: string
        bookmarks?: Array<{ user: string; comment?: string; tags?: string[]; timestamp?: string }>
      }
      if (!data) return reply.send({ count: 0, entry_url: null, comments: [] })
      const comments = (data.bookmarks ?? [])
        .filter(b => b.comment && b.comment.trim())
        .map(b => ({ user: b.user, comment: b.comment as string, tags: b.tags ?? [], timestamp: b.timestamp ?? '' }))
      reply.send({ count: data.count ?? comments.length, entry_url: data.entry_url ?? null, comments })
    } catch (err) {
      reply.status(502).send({ error: err instanceof Error ? err.message : 'Hatena unreachable' })
    }
  })
}
