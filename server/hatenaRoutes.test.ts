import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Fastify from 'fastify'
import { setupTestDb } from './__tests__/helpers/testDb.js'
import { upsertSetting } from './db.js'
import { hatenaRoutes, parseIgnoreUsers, resetHatenaCaches } from './hatenaRoutes.js'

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
    if (url.startsWith('https://s.hatena.ne.jp/entries.json')) {
      if (opts.starsOk === false) return new Response('x', { status: 500 })
      const uris = new URL(url).searchParams.getAll('uri')
      return Response.json({ entries: uris.map(uri => ({ uri, stars: opts.stars?.[uri] ?? [], colored_stars: opts.colored?.[uri] })) })
    }
    if (url.startsWith('https://s.hatena.ne.jp/entry.json')) {
      const uri = new URL(url).searchParams.get('uri') as string
      return Response.json({ entries: [{ uri, stars: opts.stars?.[uri] ?? [], colored_stars: opts.colored?.[uri] }] })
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

  it('sorts by total star count (stable), counts collapsed star items and colored stars, drops muted users', async () => {
    connect()
    upsertSetting('hatena.ignore_users', JSON.stringify(['muted']))
    mockFetch({
      stars: {
        [uri('alice', '20261201')]: [{ name: 'x' }],
        [uri('bob', '20261202')]: [{ count: 12 }, { name: 'y' }],
        [uri('muted', '20261203')]: [{ name: 'z' }],
        [uri('carol', '20261204')]: [{ name: 'x' }],
      },
      colored: {
        [uri('carol', '20261204')]: [
          { color: 'purple', stars: [{ count: 50 }, { name: 'a' }] },
          { color: 'green', stars: [{ name: 'b' }] },
        ],
      },
    })
    const res = await get()
    expect(res.statusCode).toBe(200)
    const { comments } = res.json()
    expect(comments.map((c: { user: string }) => c.user)).toEqual(['carol', 'bob', 'alice'])
    expect(comments.map((c: { stars: number }) => c.stars)).toEqual([53, 13, 1])
    expect(comments[0]).not.toHaveProperty('tags')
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

  it('falls back to entry.json when the bulk endpoint fails', async () => {
    mockFetch({ starsOk: false, stars: { [uri('carol', '20261204')]: [{ name: 'a' }, { name: 'b' }] } })
    const res = await get()
    expect(res.json().comments[0]).toMatchObject({ user: 'carol', stars: 2 })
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

describe('parseIgnoreUsers', () => {
  it('accepts the object form and a bare array, rejects anything else', () => {
    expect(parseIgnoreUsers('{"users":["a","b"]}')).toEqual(['a', 'b'])
    expect(parseIgnoreUsers('["a"]')).toEqual(['a'])
    expect(parseIgnoreUsers('{"users":"a"}')).toBeNull()
    expect(parseIgnoreUsers('')).toBeNull()
  })
})
