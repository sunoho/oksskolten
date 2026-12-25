/**
 * Scroll position of the list pages.
 *
 * A pixel offset alone is not enough: when rows above the viewport are added, removed or
 * change their height while an article is open, the same offset shows different articles.
 * So the articles that were on screen are remembered too, and the list is aligned to them.
 */

interface Anchor {
  id: string
  /** Distance from the top of the viewport */
  top: number
}

interface SavedPosition {
  y: number
  anchors: Anchor[]
}

/** How many of the visible articles are remembered (fallbacks when one is gone) */
const MAX_ANCHORS = 5
/** How long the position is held while the list is still settling */
const SETTLE_MS = 1000
/** Any of these means the user has taken over scrolling */
const USER_EVENTS = ['touchstart', 'wheel', 'mousedown', 'keydown'] as const

const scrollPositions = new Map<string, SavedPosition>()

function visibleAnchors(): Anchor[] {
  const headerHeight = document.querySelector<HTMLElement>('[data-header]')?.offsetHeight ?? 0
  const anchors: Anchor[] = []
  for (const row of document.querySelectorAll<HTMLElement>('[data-article-id]')) {
    const { top, bottom } = row.getBoundingClientRect()
    if (bottom <= headerHeight || top >= window.innerHeight) continue
    anchors.push({ id: row.dataset.articleId!, top })
    if (anchors.length === MAX_ANCHORS) break
  }
  return anchors
}

/** `withAnchors`: the list is still on screen (an article is being opened) */
export function saveScrollPosition(pathname: string, withAnchors = false) {
  scrollPositions.set(pathname, { y: window.scrollY, anchors: withAnchors ? visibleAnchors() : [] })
}

/** Returns false when none of the remembered articles is in the list */
function alignToAnchor(anchors: Anchor[]): boolean {
  for (const { id, top } of anchors) {
    const row = document.querySelector(`[data-article-id="${id}"]`)
    if (!row) continue
    const delta = row.getBoundingClientRect().top - top
    if (Math.abs(delta) >= 1) window.scrollBy(0, delta)
    return true
  }
  return false
}

/**
 * Synchronously restore scroll – call from useLayoutEffect so it runs before paint.
 * Returns a cleanup function that stops holding the position.
 */
export function restoreScrollPosition(pathname: string): (() => void) | undefined {
  const saved = scrollPositions.get(pathname)
  if (!saved || saved.y <= 0) return

  const { y, anchors } = saved
  const apply = () => {
    if (!alignToAnchor(anchors)) window.scrollTo(0, y)
  }
  window.scrollTo(0, y)
  if (anchors.length === 0) return
  apply()

  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const type of USER_EVENTS) window.removeEventListener(type, stop, true)
  }
  const until = Date.now() + SETTLE_MS
  const hold = () => {
    apply()
    if (Date.now() < until) frame = requestAnimationFrame(hold)
    else stop()
  }
  for (const type of USER_EVENTS) window.addEventListener(type, stop, { capture: true, passive: true })
  frame = requestAnimationFrame(hold)
  return stop
}
