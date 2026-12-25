import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { saveScrollPosition, restoreScrollPosition } from './use-scroll-restoration'

const ROW = 100
let scrollY = 0

/** Rows of fixed height; positions follow the simulated scroll offset */
function renderRows(ids: number[]) {
  document.body.innerHTML = ''
  ids.forEach((id, index) => {
    const row = document.createElement('div')
    row.dataset.articleId = String(id)
    row.getBoundingClientRect = () => ({ top: index * ROW - scrollY, bottom: (index + 1) * ROW - scrollY }) as DOMRect
    document.body.appendChild(row)
  })
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const topOf = (id: number) => document.querySelector(`[data-article-id="${id}"]`)!.getBoundingClientRect().top

describe('scroll restoration', () => {
  let stop: (() => void) | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY)
    vi.spyOn(window, 'scrollTo').mockImplementation(((_: number, y: number) => { scrollY = y }) as typeof window.scrollTo)
    vi.spyOn(window, 'scrollBy').mockImplementation(((_: number, dy: number) => { scrollY += dy }) as typeof window.scrollBy)
    scrollY = 1030
    renderRows(range(1, 40))
    saveScrollPosition('/inbox', true)
    scrollY = 0
  })

  afterEach(() => {
    stop?.()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns to the same offset when the list is unchanged', () => {
    stop = restoreScrollPosition('/inbox')
    expect(scrollY).toBe(1030)
  })

  it('keeps the same article in place when rows above are removed', () => {
    renderRows(range(6, 40))
    stop = restoreScrollPosition('/inbox')
    expect(topOf(11)).toBe(-30)
  })

  it('falls back to the next visible article when the first one is gone', () => {
    renderRows(range(1, 40).filter(id => id !== 11))
    stop = restoreScrollPosition('/inbox')
    expect(topOf(12)).toBe(70)
  })

  it('follows rows that change while the list is settling', () => {
    stop = restoreScrollPosition('/inbox')
    renderRows(range(6, 40))
    vi.advanceTimersByTime(100)
    expect(topOf(11)).toBe(-30)
  })

  it('lets go as soon as the user scrolls', () => {
    stop = restoreScrollPosition('/inbox')
    window.dispatchEvent(new Event('touchstart'))
    scrollY = 200
    vi.advanceTimersByTime(100)
    expect(scrollY).toBe(200)
  })
})
