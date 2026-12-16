import { useEffect, useSyncExternalStore } from 'react'
import useSWR from 'swr'
import { fetcher } from './fetcher'

// ---------------------------------------------------------------------------
// Bookmark counts: session-level store with request batching.
// Components ask for a URL's count; requests made within a short window are
// merged into one /api/hatena/counts call (the server proxies and caches it).
// ---------------------------------------------------------------------------
const counts = new Map<string, number>()
const requested = new Set<string>()
const listeners = new Set<() => void>()
let queue: string[] = []
let timer: ReturnType<typeof setTimeout> | null = null
const BATCH_WINDOW_MS = 80
const BATCH_SIZE = 50

function emit() {
  listeners.forEach(l => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function flush() {
  timer = null
  const urls = queue
  queue = []
  for (let i = 0; i < urls.length; i += BATCH_SIZE) {
    const chunk = urls.slice(i, i + BATCH_SIZE)
    const qs = chunk.map(u => `url=${encodeURIComponent(u)}`).join('&')
    fetcher(`/api/hatena/counts?${qs}`)
      .then((res: { counts: Record<string, number> }) => {
        for (const u of chunk) counts.set(u, res.counts?.[u] ?? 0)
        emit()
      })
      .catch(() => {
        // Allow a later mount to retry
        for (const u of chunk) requested.delete(u)
      })
  }
}

export function requestHatenaCount(url: string) {
  if (requested.has(url)) return
  requested.add(url)
  queue.push(url)
  if (!timer) timer = setTimeout(flush, BATCH_WINDOW_MS)
}

/** Adjust a cached count after the user adds/removes their own bookmark */
export function bumpHatenaCount(url: string, delta: number) {
  counts.set(url, Math.max(0, (counts.get(url) ?? 0) + delta))
  emit()
}

/** Bookmark count of a URL (undefined while loading / unavailable) */
export function useHatenaCount(url: string | undefined): number | undefined {
  useEffect(() => {
    if (url) requestHatenaCount(url)
  }, [url])
  return useSyncExternalStore(subscribe, () => (url ? counts.get(url) : undefined))
}

// ---------------------------------------------------------------------------
// Connection status
// ---------------------------------------------------------------------------
export interface HatenaStatus {
  configured: boolean
  connected: boolean
  user: string | null
  private: boolean
}

export function useHatenaStatus() {
  return useSWR<HatenaStatus>('/api/hatena/status', fetcher)
}

/** Public entry (comments) page of an article URL on Hatena Bookmark */
export function hatenaEntryUrl(url: string): string {
  const stripped = url.replace(/^https?:\/\//, '').replace(/#/g, '%23')
  return url.startsWith('https://')
    ? `https://b.hatena.ne.jp/entry/s/${stripped}`
    : `https://b.hatena.ne.jp/entry/${stripped}`
}
