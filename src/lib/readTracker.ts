/**
 * Session-level read tracker.
 * Keeps article IDs that were marked as read during this browser session.
 * Cleared on full page reload — which is exactly the Inbox behaviour we want.
 */
const readIds = new Set<number>()

export function trackRead(id: number) {
  readIds.add(id)
}

/** Forget a read article (marked as unread again). */
export function untrackRead(id: number) {
  readIds.delete(id)
}

/** Snapshot of every article id read during this session. */
export function getReadIds(): Set<number> {
  return new Set(readIds)
}

export function isReadInSession(id: number): boolean {
  return readIds.has(id)
}
