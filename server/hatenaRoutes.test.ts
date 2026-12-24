import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Fastify from 'fastify'
import { setupTestDb } from './__tests__/helpers/testDb.js'
import { upsertSetting } from './db.js'
import { hatenaRoutes, extractIgnoreUsers, resetHatenaCaches } from './hatenaRoutes.js'

const COMMENTS_URL = 'https://b.hatena.ne.jp/entry/jsonlite/'
const bookmarks = [
  { user: 'alice', comment: 'first', tags: [], timestamp: '2026/12/01 10:00' },
  { user: 'bob', comment: 'second', tags: [], timestamp: '2026/12/02 11:00' },
  { user: 'muted', comment: 'muted comment', tags: [], timestamp: '2026/12/03 12:00' },
  { user: 'carol', comment: 'third', tags: [], timestamp: '2026/12/04 13:00' },
  { user: 'nocomment', comment: '', tags: [], timestamp: '2026/12/05 14:00' },
]

function mockFetch(opts: { ignore?: unknown; stars?: Record<string, unknown[]>; starsOk?: boolean }) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: { headers?: Record<string, string> }) => {
    const url = String(input)
    calls.push(url)
    if (url.startsWith(COMMENTS_URL)) {
      return Response.json({ count: 5, entry_url: 'https://b.hatena.ne.jp/entry/1', eid: '999', bookmarks })
    }
    if (url.startsWith('https://b.hatena.ne.jp/api/my/ignore_users')) {
      expect(init?.headers?.Authorization).toContain('OAuth ')
      return Response.json(opts.ignore ?? [])
    }
    if (url.startsWith('https://s.hatena.ne.jp/entries.json')) {
      if (opts.starsOk === false) return new Response('x', { status: 500 })
      const uris = new URL(url).searchParams.getAll('uri')
      return Response.json({ entries: uris.map(uri => ({ uri, stars: opts.stars?.[uri] ?? [] })) })
    }
    if (url.startsWith('https://s.hatena.ne.jp/entry.json')) {
      const uri = new URL(url).searchParams.get('uri') as string
      return Response.json({ entries: [{ uri, stars: opts.stars?.[uri] ?? [] }] })
    }
    throw new Error(`unexpected fetch ${url}`)
  }))
  return calls
}

const uri = (user: string, day: string) => `https://b.hatena.ne.jp/${user}/${day}#bookmark-999`

describe('GET /api/hatena/comments', () => {
  let app: ReturnType<typeof Fastify>
  beforeEach(async () => {
    process.env.AUTH_DISABLED = '1'
    setupTestDb()
    resetHatenaCaches()
    app = Fastify()
    await app.register(hatenaRoutes)
  })
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.AUTH_DISABLED })

  let n = 0
  const connect = () => {
    upsertSetting('hatena.consumer_key', 'ck'); upsertSetting('hatena.consumer_secret', 'cs')
    upsertSetting('hatena.access_token', `at${++n}`); upsertSetting('hatena.access_secret', 'as')
  }
  const get = () => app.inject({ method: 'GET', url: '/api/hatena/comments?url=' + encodeURIComponent('https://example.com/a') })

  it('sorts by yellow star count (stable), counts collapsed star items, drops muted users', async () => {
    connect()
    mockFetch({
      ignore: { users: ['muted'] },
      stars: {
        [uri('alice', '20261201')]: [{ name: 'x' }],
        [uri('bob', '20261202')]: [{ count: 12 }, { name: 'y' }],
        [uri('muted', '20261203')]: [{ name: 'z' }],
        [uri('carol', '20261204')]: [{ name: 'x' }],
      },
    })
    const res = await get()
    expect(res.statusCode).toBe(200)
    const { comments } = res.json()
    expect(comments.map((c: { user: string }) => c.user)).toEqual(['bob', 'alice', 'carol'])
    expect(comments.map((c: { stars: number }) => c.stars)).toEqual([13, 1, 1])
    expect(comments[0]).not.toHaveProperty('tags')
  })

  it('works without a Hatena connection (no mute list, original order)', async () => {
    const calls = mockFetch({})
    const res = await get()
    expect(res.json().comments.map((c: { user: string }) => c.user)).toEqual(['alice', 'bob', 'muted', 'carol'])
    expect(calls.some(u => u.includes('ignore_users'))).toBe(false)
  })

  it('falls back to entry.json when the bulk endpoint fails', async () => {
    mockFetch({ starsOk: false, stars: { [uri('carol', '20261204')]: [{ name: 'a' }, { name: 'b' }] } })
    const res = await get()
    expect(res.json().comments[0]).toMatchObject({ user: 'carol', stars: 2 })
  })

  it('ignores a mute list that would hide every commenter', async () => {
    connect()
    mockFetch({ ignore: ['alice', 'bob', 'muted', 'carol'] })
    const res = await get()
    expect(res.json().comments.map((c: { user: string }) => c.user)).toEqual(['alice', 'bob', 'muted', 'carol'])
  })

  it('still answers when the mute list request fails', async () => {
    connect()
    mockFetch({})
    const orig = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: unknown) => String(u).includes('ignore_users') ? new Response('', { status: 403 }) : (orig as typeof fetch)(u, i as RequestInit)))
    const res = await get()
    expect(res.statusCode).toBe(200)
    expect(res.json().comments).toHaveLength(4)
  })
})

describe('extractIgnoreUsers', () => {
  it('accepts several response shapes', () => {
    expect(extractIgnoreUsers(['a', 'b'])).toEqual(['a', 'b'])
    expect(extractIgnoreUsers({ users: [{ name: 'a' }, { url_name: 'b' }] })).toEqual(['a', 'b'])
    expect(extractIgnoreUsers({ ignore_users: ['a'] })).toEqual(['a'])
    expect(extractIgnoreUsers(null)).toEqual([])
  })
})
