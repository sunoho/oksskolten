import { describe, it, expect, beforeEach } from 'vitest'
import { recordHistoryEntry, stepsBackTo } from './historyStack'

describe('historyStack', () => {
  beforeEach(() => sessionStorage.clear())

  it('goes one step back from an article to its list', () => {
    recordHistoryEntry('a', '/inbox', 'POP')
    recordHistoryEntry('b', '/example.com/1', 'PUSH')
    expect(stepsBackTo('/inbox')).toBe(1)
  })

  it('skips the articles opened from another article', () => {
    recordHistoryEntry('a', '/inbox', 'POP')
    recordHistoryEntry('b', '/example.com/1', 'PUSH')
    recordHistoryEntry('c', '/example.com/2', 'PUSH')
    expect(stepsBackTo('/inbox')).toBe(2)
  })

  it('follows the browser back button and replaced entries', () => {
    recordHistoryEntry('a', '/inbox', 'POP')
    recordHistoryEntry('b', '/example.com/1', 'PUSH')
    recordHistoryEntry('a', '/inbox', 'POP')
    recordHistoryEntry('c', '/example.com/2', 'PUSH')
    recordHistoryEntry('d', '/example.com/3', 'REPLACE')
    expect(stepsBackTo('/inbox')).toBe(1)
  })

  it('returns null when an article was opened directly', () => {
    recordHistoryEntry('a', '/example.com/1', 'POP')
    expect(stepsBackTo('/inbox')).toBeNull()
  })
})
