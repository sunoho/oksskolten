/**
 * Small helpers shared by the sidebar and the article list.
 *
 * - Sidebar clicks are timestamped so the article list can tell that a
 *   navigation came from the sidebar (=> refresh and drop read articles),
 *   as opposed to e.g. coming back from an article page (=> keep them).
 * - openInBackgroundTab() opens a URL in a new tab without focusing it, as far
 *   as the browser allows (a synthetic ctrl/cmd-click behaves like a real one in Chromium).
 */
let lastSidebarClickAt = 0

export function markSidebarNavigation() {
  lastSidebarClickAt = Date.now()
}

export function isRecentSidebarNavigation(withinMs = 2000): boolean {
  return Date.now() - lastSidebarClickAt < withinMs
}

export function openInBackgroundTab(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
  a.dispatchEvent(new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    view: window,
    ctrlKey: !isMac,
    metaKey: isMac,
  }))
}
