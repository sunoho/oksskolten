/**
 * The history entries visited in this tab, so that the article page can go *back* to the
 * list it came from (like the browser's back button) instead of opening the list anew.
 */

interface Entry {
  key: string
  pathname: string
}

const STORAGE_KEY = 'history-stack'

function load(): Entry[] {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]') as Entry[]
  } catch {
    return []
  }
}

/** Call on every navigation */
export function recordHistoryEntry(key: string, pathname: string, type: 'POP' | 'PUSH' | 'REPLACE') {
  const stack = load()
  const known = stack.findIndex(e => e.key === key)
  if (known >= 0) stack.length = known
  else if (type === 'REPLACE') stack.pop()
  // A POP to an entry we never saw: what lies behind it is unknown
  else if (type === 'POP') stack.length = 0
  stack.push({ key, pathname })
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stack))
}

/** How many entries to go back to reach `pathname`, or null when it is not behind us */
export function stepsBackTo(pathname: string): number | null {
  const stack = load()
  for (let i = stack.length - 2; i >= 0; i--) {
    if (stack[i].pathname === pathname) return stack.length - 1 - i
  }
  return null
}
