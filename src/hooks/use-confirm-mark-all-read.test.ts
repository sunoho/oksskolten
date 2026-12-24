import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useConfirmMarkAllRead } from './use-confirm-mark-all-read'

describe('useConfirmMarkAllRead', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('defaults to "on"', () => {
    const { result } = renderHook(() => useConfirmMarkAllRead())
    expect(result.current.confirmMarkAllRead).toBe('on')
  })

  it('reads stored value from localStorage', () => {
    localStorage.setItem('confirm-mark-all-read', 'off')
    const { result } = renderHook(() => useConfirmMarkAllRead())
    expect(result.current.confirmMarkAllRead).toBe('off')
  })

  it('ignores invalid localStorage values', () => {
    localStorage.setItem('confirm-mark-all-read', 'invalid')
    const { result } = renderHook(() => useConfirmMarkAllRead())
    expect(result.current.confirmMarkAllRead).toBe('on')
  })

  it('persists changes to localStorage', () => {
    const { result } = renderHook(() => useConfirmMarkAllRead())
    act(() => result.current.setConfirmMarkAllRead('off'))
    expect(result.current.confirmMarkAllRead).toBe('off')
    expect(localStorage.getItem('confirm-mark-all-read')).toBe('off')
  })
})
