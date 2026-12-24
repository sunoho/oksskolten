import { useEffect } from 'react'

/**
 * Swipe from left to right to go back (article page → list).
 * Ignores swipes that start on horizontally scrollable content or while a dialog is open.
 */
export function useSwipeBack(onBack: () => void) {
  useEffect(() => {
    let start: { x: number; y: number } | null = null

    const onTouchStart = (e: TouchEvent) => {
      const target = e.target
      const blocked = !(target instanceof Element)
        || e.touches.length !== 1
        || target.closest('pre, table, [data-no-swipe-back], [role="dialog"], [role="alertdialog"]')
        || document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')
      if (blocked) { start = null; return }
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY }
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (!start) return
      const dx = e.changedTouches[0].clientX - start.x
      const dy = e.changedTouches[0].clientY - start.y
      start = null
      if (dx > 80 && Math.abs(dy) < dx * 0.6) onBack()
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchend', onTouchEnd)
    }
  }, [onBack])
}
