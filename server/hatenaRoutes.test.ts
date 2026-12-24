import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Fastify from 'fastify'
import { setupTestDb } from './__tests__/helpers/testDb.js'
import { upsertSetting } from './db.js'
import { hatenaRoutes, parseIgnoreUsers, resetHatenaCaches, countStarsByColor } from './hatenaRoutes.js'

const COMMENTS_URL = 'https://b.hatena.ne.jp/entry/jsonlite/'
const bookmarks = [
  { user: 'alice', comment: 'first', tags: [], timestamp: '2026/12/01 10:00' },
  { user: 'bob', comment: 'second', tags: [], timestamp: '2026/12/02 11:00' },
  { user: 'muted', comment: 'muted comment', tags: [], timestamp: '2026/12/03 12:00' },
  { user: 'carol', comment: 'third', tags: [], timestamp: '2026/12/04 13:00' },
  { user: 'nocomment', comment: '', tags: [], timestamp: '2026/12/05 14:00' },
]

function mockFetch(opts: { stars?: Record<string, unknown[]>; colored?: Record<string, unknown[]>; starsOk?: boolean }) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input)
    calls.push(url)
    if (url.startsWith(COMMENTS_URL)) {
      return Response.json({ count: 5, entry_url: 'https://b.hatena.ne.jp/entry/1', eid: '999', bookmarks })
    }
    if (url.startsWith('https://s.hatena.com/entry.json')) {
      if (opts.starsOk === false) return new Response('x', { status: 500 })
      const uri = new URL(url).searchParams.get('uri') as string
      return Response.json({ can_comment: 0, entries: [{ can_comment: 0, stars: opts.stars?.[uri] ?? [], colored_stars: opts.colored?.[uri], uri }] })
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

  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `u${i}`, quote: '' }))

  it('sorts by total star count (stable), keeps the per-color counts, drops muted users', async () => {
    connect()
    upsertSetting('hatena.ignore_users', JSON.stringify(['muted']))
    mockFetch({
      stars: {
        [uri('alice', '20261201')]: many(1),
        [uri('bob', '20261202')]: many(57),
        [uri('muted', '20261203')]: many(9),
        [uri('carol', '20261204')]: many(1),
      },
      colored: {
        [uri('carol', '20261204')]: [
          { color: 'green', stars: many(1) },
          { color: 'blue', stars: many(21) },
        ],
      },
    })
    const res = await get()
    expect(res.statusCode).toBe(200)
    const { comments } = res.json()
    expect(comments.map((c: { user: string }) => c.user)).toEqual(['bob', 'carol', 'alice'])
    expect(comments[0].stars).toEqual({ yellow: 57, green: 0, red: 0, blue: 0, purple: 0 })
    expect(comments[1].stars).toEqual({ yellow: 1, green: 1, red: 0, blue: 21, purple: 0 })
    expect(comments[0]).not.toHaveProperty('tags')
  })

  it('keeps the original order for equal totals', async () => {
    mockFetch({ stars: { [uri('alice', '20261201')]: many(2), [uri('carol', '20261204')]: many(2) } })
    const res = await get()
    expect(res.json().comments.map((c: { user: string }) => c.user)).toEqual(['alice', 'carol', 'bob', 'muted'])
  })

  it('applies the mute list without a Hatena connection', async () => {
    upsertSetting('hatena.ignore_users', JSON.stringify(['alice', 'carol']))
    mockFetch({})
    const res = await get()
    expect(res.json().comments.map((c: { user: string }) => c.user)).toEqual(['bob', 'muted'])
  })

  it('works without a Hatena connection (no mute list, original order)', async () => {
    mockFetch({})
    const res = await get()
    expect(res.json().comments.map((c: { user: string }) => c.user)).toEqual(['alice', 'bob', 'muted', 'carol'])
  })

  it('shows comments without stars when the star API fails', async () => {
    mockFetch({ starsOk: false })
    const res = await get()
    expect(res.statusCode).toBe(200)
    expect(res.json().comments).toHaveLength(4)
    expect(res.json().comments[0].stars).toEqual({ yellow: 0, green: 0, red: 0, blue: 0, purple: 0 })
  })
})

describe('/api/hatena/ignore-users', () => {
  let app: ReturnType<typeof Fastify>
  beforeEach(async () => {
    process.env.AUTH_DISABLED = '1'
    setupTestDb()
    app = Fastify()
    await app.register(hatenaRoutes)
  })
  afterEach(() => { delete process.env.AUTH_DISABLED })
  const put = (json: string) => app.inject({ method: 'PUT', url: '/api/hatena/ignore-users', payload: { json } })

  it('saves a pasted {"users": [...]} list, counts it and clears it', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/hatena/ignore-users' })).json().count).toBe(0)
    const res = await put('{"users":["a","b","a"," c "]}')
    expect(res.statusCode).toBe(200)
    expect(res.json().count).toBe(3)
    expect((await app.inject({ method: 'GET', url: '/api/hatena/ignore-users' })).json().count).toBe(3)
    expect((await app.inject({ method: 'DELETE', url: '/api/hatena/ignore-users' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/hatena/ignore-users' })).json().count).toBe(0)
  })

  it('rejects text that is not a mute list and keeps the old one', async () => {
    await put('{"users":["a"]}')
    expect((await put('not json')).statusCode).toBe(400)
    expect((await put('{"users":[1,2]}')).statusCode).toBe(400)
    expect((await put('{"foo":[]}')).statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: '/api/hatena/ignore-users' })).json().count).toBe(1)
  })
})

describe('countStarsByColor', () => {
  it('counts every color and numeric count items', () => {
    expect(countStarsByColor({
      stars: [{ name: 'a' }, { name: 'a' }, { count: 10 }],
      colored_stars: [{ color: 'purple', stars: [{ name: 'b' }] }, { color: 'unknown', stars: [{ name: 'c' }] }],
    })).toEqual({ yellow: 12, green: 0, red: 0, blue: 0, purple: 1 })
    expect(countStarsByColor({})).toEqual({ yellow: 0, green: 0, red: 0, blue: 0, purple: 0 })
  })
})

describe('parseIgnoreUsers', () => {
  it('accepts the object form and a bare array, rejects anything else', () => {
    expect(parseIgnoreUsers('{"users":["a","b"]}')).toEqual(['a', 'b'])
    expect(parseIgnoreUsers('["a"]')).toEqual(['a'])
    expect(parseIgnoreUsers('{"users":"a"}')).toBeNull()
    expect(parseIgnoreUsers('')).toBeNull()
  })
})
