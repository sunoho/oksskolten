import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LocaleContext } from '../../lib/i18n'
import type { ArticleListItem } from '../../../shared/types'

// Capture the drag handler so a swipe can be simulated
let dragEnd: (e: unknown, info: { offset: { x: number }; velocity: { x: number } }) => void

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, onDragEnd }: any) => {
      if (onDragEnd) dragEnd = onDragEnd
      return <div className={className}>{children}</div>
    },
  },
  animate: vi.fn(),
  useMotionValue: () => 0,
  useTransform: () => 0,
}))

vi.mock('./article-card', () => ({
  ArticleCard: () => <div />,
}))

import { SwipeableArticleCard } from './swipeable-article-card'

const article = { id: 1, url: 'https://example.com/1', bookmarked_at: null, liked_at: null } as ArticleListItem
const actions = { isRead: false, onToggleRead: vi.fn(), onToggleBookmark: vi.fn(), onToggleLike: vi.fn() }

function renderCard() {
  const { container } = render(
    <MemoryRouter>
      <LocaleContext.Provider value={{ locale: 'en', setLocale: vi.fn() }}>
        <SwipeableArticleCard
          article={article}
          layout="list"
          dateMode="relative"
          indicatorStyle="dot"
          showUnreadIndicator
          showThumbnails
          swipeActions={actions}
        />
      </LocaleContext.Provider>
    </MemoryRouter>,
  )
  return container.firstElementChild as HTMLElement
}

const swipe = (x: number) => act(() => dragEnd(null, { offset: { x }, velocity: { x: 0 } }))
const isOpen = (row: HTMLElement) => row.hasAttribute('data-no-drawer-swipe')

describe('SwipeableArticleCard', () => {
  beforeEach(() => vi.clearAllMocks())

  it('leaves a right swipe to the sidebar', () => {
    const row = renderCard()
    swipe(120)
    expect(isOpen(row)).toBe(false)
  })

  it('reveals the buttons on a left swipe without marking as read', () => {
    const row = renderCard()
    swipe(-120)
    expect(isOpen(row)).toBe(true)
    expect(actions.onToggleRead).not.toHaveBeenCalled()
  })

  it('closes on a right swipe while open', () => {
    const row = renderCard()
    swipe(-120)
    swipe(60)
    expect(isOpen(row)).toBe(false)
  })

  it('orders the buttons as read later, like, read', () => {
    renderCard()
    const labels = screen.getAllByRole('button').map(b => b.getAttribute('aria-label'))
    expect(labels).toEqual(['Read later', 'Like', 'Mark as read'])
  })

  it('toggles the read state with the read button', () => {
    const row = renderCard()
    swipe(-120)
    fireEvent.click(screen.getByRole('button', { name: 'Mark as read' }))
    expect(actions.onToggleRead).toHaveBeenCalledOnce()
    expect(isOpen(row)).toBe(false)
  })
})
