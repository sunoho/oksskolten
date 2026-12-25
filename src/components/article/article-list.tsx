import { useState, useRef, useEffect, useCallback, useImperativeHandle, forwardRef, useMemo } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import useSWR from 'swr'
import useSWRInfinite from 'swr/infinite'
import { useSWRConfig } from 'swr'
import { fetcher } from '../../lib/fetcher'
import { markSeenOnServer } from '../../lib/markSeenWithQueue'
import { useI18n } from '../../lib/i18n'
import { trackRead, untrackRead, getReadIds, isReadInSession } from '../../lib/readTracker'
import { isRecentSidebarNavigation, openInBackgroundTab } from '../../lib/listNavigation'
import { useIsTouchDevice } from '../../hooks/use-is-touch-device'
import { useClipFeedId } from '../../hooks/use-clip-feed-id'
import { useAppLayout } from '../../app'
import { ArticleCard, type ArticleDisplayConfig } from './article-card'
import { FeedMetricsBar } from '../feed/feed-metrics-bar'
import { UnreadOnlyMenuItems } from '../feed/unread-only-menu-items'
import { SwipeableArticleCard } from './swipeable-article-card'
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from '../ui/context-menu'
import { CheckCheck, ExternalLink, ListChecks, Mail, MailOpen } from 'lucide-react'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { articleUrlToPath } from '../../lib/url'
import { ArticleOverlay } from './article-overlay'
import { PullToRefresh } from '../layout/pull-to-refresh'
import { useFetchProgressContext } from '../../contexts/fetch-progress-context'
import { toast } from 'sonner'
import { Mascot } from '../ui/mascot'
import { FeedErrorBanner } from '../feed/feed-error-banner'
import { Skeleton } from '../ui/skeleton'
import { useKeyboardNavigationContext } from '../../contexts/keyboard-navigation-context'
import { useKeyboardNavigation } from '../../hooks/use-keyboard-navigation'
import { apiPatch, apiPost } from '../../lib/fetcher'
import type { ArticleListItem, FeedWithCounts } from '../../../shared/types'
import type { LayoutName } from '../../data/layouts'

interface ArticlesResponse {
  articles: ArticleListItem[]
  total: number
  has_more: boolean
  total_without_floor?: number
  total_all?: number
}

const PAGE_SIZE = 20

/** How often (ms) to flush the batch of read article IDs to the server */
const BATCH_FLUSH_INTERVAL = 1500

export interface ArticleListHandle {
  revalidate: () => void
  markAllRead: () => Promise<void>
}

export const ArticleList = forwardRef<ArticleListHandle, object>(function ArticleList(_props, ref) {
  const location = useLocation()
  const navigate = useNavigate()
  const { feedId: feedIdParam, categoryId: categoryIdParam } = useParams<{ feedId?: string; categoryId?: string }>()
  const { settings } = useAppLayout()
  const clipFeedId = useClipFeedId()

  const isInbox = location.pathname === '/inbox'
  const isBookmarks = location.pathname === '/bookmarks'
  const isLikes = location.pathname === '/likes'
  const isHistory = location.pathname === '/history'
  const isClips = location.pathname === '/clips'
  const isCollectionView = isBookmarks || isLikes || isHistory || isClips

  const { data: feedsData } = useSWR<{ feeds: FeedWithCounts[] }>('/api/feeds', fetcher)
  const feedId = feedIdParam ? Number(feedIdParam) : (isClips && clipFeedId ? clipFeedId : undefined)
  const currentFeed = feedId && feedsData ? feedsData.feeds.find(f => f.id === feedId) : undefined
  const categoryId = categoryIdParam ? Number(categoryIdParam) : undefined
  const [showReadArticles, setShowReadArticles] = useState(false)
  const unreadOnlySetting = settings.categoryUnreadOnly
  const categoryUnreadOnly = !!categoryId && unreadOnlySetting === 'on'
  // Inbox is always unread-only; categories follow the setting
  const unreadOnly = isInbox || (categoryUnreadOnly && !showReadArticles)
  const bookmarkedOnly = isBookmarks
  const likedOnly = isLikes
  const readOnly = isHistory
  const { autoMarkRead, dateMode, indicatorStyle, layout, articleOpenMode, keyboardNavigation, keybindings } = settings
  const [overlayUrl, setOverlayUrl] = useState<string | null>(null)
  const [noFloor, setNoFloor] = useState(false)
  const displayConfig: ArticleDisplayConfig = useMemo(() => ({
    dateMode,
    indicatorStyle,
    showUnreadIndicator: settings.showUnreadIndicator === 'on',
    showThumbnails: settings.showThumbnails === 'on',
  }), [dateMode, indicatorStyle, settings.showUnreadIndicator, settings.showThumbnails])
  const isGridLayout = layout === 'card' || layout === 'magazine'
  const { t } = useI18n()
  const { progress, startFeedFetch } = useFetchProgressContext()
  const { mutate: globalMutate } = useSWRConfig()
  const getKey = (pageIndex: number, previousPageData: ArticlesResponse | null) => {
    if (previousPageData && !previousPageData.has_more) return null
    const params = new URLSearchParams()
    if (feedId) params.set('feed_id', String(feedId))
    if (categoryId) params.set('category_id', String(categoryId))
    if (unreadOnly) params.set('unread', '1')
    if (bookmarkedOnly) params.set('bookmarked', '1')
    if (likedOnly) params.set('liked', '1')
    if (readOnly) params.set('read', '1')
    if (noFloor) params.set('no_floor', '1')
    params.set('limit', String(PAGE_SIZE))
    params.set('offset', String(pageIndex * PAGE_SIZE))
    return `/api/articles?${params.toString()}`
  }

  const { data, error, size, setSize, isLoading, isValidating, mutate } = useSWRInfinite<ArticlesResponse>(
    getKey,
    fetcher,
    {
      revalidateFirstPage: isCollectionView,
    },
  )

  // Ids hidden from unread-only lists. Read articles stay visible (shown as read) until the
  // user picks Inbox / a category / etc. in the sidebar; only then everything read in this
  // session is dropped from the list.
  const [hiddenIds, setHiddenIds] = useState<Set<number>>(() => isRecentSidebarNavigation() ? getReadIds() : new Set())

  const rawArticles = useMemo(() => data ? data.flatMap(page => page.articles) : [], [data])
  const articles = useMemo(
    () => unreadOnly ? rawArticles.filter(a => !hiddenIds.has(a.id)) : rawArticles,
    [rawArticles, unreadOnly, hiddenIds],
  )
  const hasMore = data ? data[data.length - 1]?.has_more ?? false : false
  const allHiddenLocally = !!data && (data[0]?.articles.length ?? 0) > 0 && articles.length === 0 && !hasMore
  const isEmpty = data?.[0]?.articles.length === 0 || allHiddenLocally
  const totalAll = data?.[0]?.total_all
  const allReadEmpty = isEmpty && categoryUnreadOnly && !showReadArticles && ((totalAll != null && totalAll > 0) || allHiddenLocally)
  const hiddenByFloor = data?.[0]?.total_without_floor != null
    ? data[0].total_without_floor - (data[0].total ?? 0)
    : 0

  // ---------------------------------------------------------------------------
  // Keyboard navigation
  // ---------------------------------------------------------------------------
  const { focusedItemId, setFocusedItemId, setArticleIds, setArticleUrls, setLastListUrl } = useKeyboardNavigationContext()
  const isKeyboardNavEnabled = keyboardNavigation === 'on' && !isGridLayout

  const articleIds = useMemo(() => articles.map(a => String(a.id)), [articles])
  const articleUrls = useMemo(() => {
    const map: Record<string, string> = {}
    for (const a of articles) map[String(a.id)] = a.url
    return map
  }, [articles])

  useEffect(() => {
    setArticleIds(articleIds)
    setArticleUrls(articleUrls)
  }, [articleIds, articleUrls, setArticleIds, setArticleUrls])

  useEffect(() => {
    setLastListUrl(location.pathname)
  }, [location.pathname, setLastListUrl])

  const articleMap = useMemo(() => {
    const map = new Map<string, ArticleListItem>()
    for (const a of articles) map.set(String(a.id), a)
    return map
  }, [articles])

  const isOverlayMode = articleOpenMode === 'overlay'
  // Short debounce after overlay close to prevent Escape from immediately clearing focus
  const escapeDebounceRef = useRef(false)

  // ---------------------------------------------------------------------------
  // Bookmark / like toggles (shared by keyboard shortcut, desktop buttons, swipe)
  // ---------------------------------------------------------------------------
  const toggleFlag = useCallback((article: ArticleListItem, kind: 'bookmark' | 'like') => {
    const field = kind === 'bookmark' ? 'bookmarked_at' : 'liked_at'
    const next = !article[field]
    const stamp = next ? new Date().toISOString() : null
    // Optimistic update on the list's SWR cache
    void mutate(
      (pages) => pages?.map(page => ({
        ...page,
        articles: page.articles.map(a =>
          a.id === article.id ? { ...a, [field]: stamp } : a
        ),
      })),
      { revalidate: false },
    )
    // Also update the by-url cache so an open overlay (article-detail) reflects
    // the change immediately. ArticleDetail keys its SWR off the article URL,
    // which is a separate cache from the list and would otherwise stay stale.
    const byUrlKey = `/api/articles/by-url?url=${encodeURIComponent(article.url)}`
    void globalMutate(
      byUrlKey,
      (curr: Record<string, unknown> | undefined) => (curr ? { ...curr, [field]: stamp } : curr),
      { revalidate: false },
    )
    const request = kind === 'bookmark'
      ? apiPatch(`/api/articles/${article.id}/bookmark`, { bookmarked: next })
      : apiPatch(`/api/articles/${article.id}/like`, { liked: next })
    request
      .then(() => {
        void globalMutate((key: string) => typeof key === 'string' && key.startsWith('/api/feeds'))
      })
      .catch(() => {
        // Roll back on failure
        void mutate()
        void globalMutate(byUrlKey)
      })
  }, [mutate, globalMutate])

  useKeyboardNavigation({
    items: articleIds,
    focusedItemId,
    onFocusChange: (id) => {
      setFocusedItemId(id)
      const el = document.querySelector(`[data-article-id="${id}"]`)
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      // Overlay mode: open article immediately on j/k
      if (isOverlayMode) {
        const article = articleMap.get(id)
        if (article) setOverlayUrl(article.url)
      }
    },
    onEnter: isOverlayMode ? undefined : (id) => {
      // Page mode: Enter to navigate
      const article = articleMap.get(id)
      if (article) {
        void navigate(articleUrlToPath(article.url))
      }
    },
    onEscape: () => {
      if (escapeDebounceRef.current) return
      setFocusedItemId(null)
    },
    onBookmarkToggle: (id) => {
      const article = articleMap.get(id)
      if (article) toggleFlag(article, 'bookmark')
    },
    onOpenExternal: (id) => {
      const article = articleMap.get(id)
      if (article?.url) window.open(article.url, '_blank')
    },
    onNearEnd: () => loadMoreRef.current(),
    enabled: isKeyboardNavEnabled,
    keyBindings: keybindings,
  })

  // ---------------------------------------------------------------------------
  // Infinite scroll
  // ---------------------------------------------------------------------------
  const sentinelRef = useRef<HTMLDivElement>(null)

  // Keep loadMore in a stable ref so the IntersectionObserver callback
  // always sees the latest values without needing to recreate the observer.
  const loadMoreRef = useRef(() => {})
  loadMoreRef.current = () => {
    if (hasMore && !isValidating) {
      void setSize(size + 1)
    }
  }

  // Stable observer — created once via ref callback when sentinel mounts.
  const sentinelObserverRef = useRef<IntersectionObserver | null>(null)
  const sentinelCallbackRef = useCallback((node: HTMLDivElement | null) => {
    // Cleanup previous
    sentinelObserverRef.current?.disconnect()
    sentinelObserverRef.current = null
    sentinelRef.current = node

    if (!node) return
    const observer = new IntersectionObserver(
      entries => { if (entries[0].isIntersecting) loadMoreRef.current() },
      { rootMargin: '200px' },
    )
    observer.observe(node)
    sentinelObserverRef.current = observer
  }, [])

  // Re-trigger loading when a fetch completes while sentinel is still visible.
  // IntersectionObserver only fires on threshold crossings, so if the sentinel
  // stays within the viewport after new articles render, no event fires and
  // pagination stalls. This effect covers that gap.
  useEffect(() => {
    if (!isValidating && hasMore && sentinelRef.current) {
      const rect = sentinelRef.current.getBoundingClientRect()
      if (rect.top < window.innerHeight + 200) {
        void setSize(prev => prev + 1)
      }
    }
  }, [isValidating, hasMore, setSize])

  // ---------------------------------------------------------------------------
  // Auto-mark-as-read on scroll
  //
  // - IntersectionObserver fires when an article overlaps the header (48px)
  // - UI updates instantly via React state (autoReadIds)
  // - API calls are batched and flushed every ~1.5 s
  // ---------------------------------------------------------------------------
  const [autoReadIds, setAutoReadIds] = useState<Set<number>>(() => new Set())
  const observerRef = useRef<IntersectionObserver | null>(null)
  const batchQueue = useRef(new Set<number>())
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Read-state writes are sent one after another, so that a batch still in flight
  // can never overwrite a later "mark as unread" (and vice versa)
  const seenWriteRef = useRef<Promise<unknown>>(Promise.resolve())

  const flushBatch = useCallback(() => {
    if (batchQueue.current.size === 0) return
    const ids = [...batchQueue.current]
    batchQueue.current.clear()
    seenWriteRef.current = seenWriteRef.current
      .then(() => markSeenOnServer(ids))
      .then(() => {
        void globalMutate(
          (key: string) => typeof key === 'string' && key.startsWith('/api/feeds'),
        )
      })
      .catch(() => {})
  }, [globalMutate])

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current) return
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null
      flushBatch()
    }, BATCH_FLUSH_INTERVAL)
  }, [flushBatch])

  // Mark an article as read: instant UI update + queue for server batch
  const markRead = useCallback((articleId: number) => {
    setAutoReadIds(prev => {
      if (prev.has(articleId)) return prev
      const next = new Set(prev)
      next.add(articleId)
      return next
    })
    trackRead(articleId)
    batchQueue.current.add(articleId)
    scheduleFlush()
  }, [scheduleFlush])

  // Mark a single article as unread again
  const markUnread = useCallback((article: ArticleListItem) => {
    // Undo every local record of "read", including a batch entry that is not sent yet
    batchQueue.current.delete(article.id)
    untrackRead(article.id)
    setAutoReadIds(prev => {
      if (!prev.has(article.id)) return prev
      const next = new Set(prev)
      next.delete(article.id)
      return next
    })
    void mutate(
      (pages) => pages?.map(page => ({
        ...page,
        articles: page.articles.map(a =>
          a.id === article.id ? { ...a, seen_at: null, read_at: null } : a
        ),
      })),
      { revalidate: false },
    )
    void globalMutate(
      `/api/articles/by-url?url=${encodeURIComponent(article.url)}`,
      (curr: Record<string, unknown> | undefined) => (curr ? { ...curr, seen_at: null, read_at: null } : curr),
      { revalidate: false },
    )
    seenWriteRef.current = seenWriteRef.current
      .then(() => apiPatch(`/api/articles/${article.id}/seen`, { seen: false }))
      .then(() => {
        void globalMutate((key: string) => typeof key === 'string' && key.startsWith('/api/feeds'))
      })
      .catch(() => {
        // Roll back on failure
        markRead(article.id)
        toast.error(t('toast.markUnreadFailed'))
      })
  }, [mutate, globalMutate, markRead, t])

  // Stable ref so the observer callback always sees the latest markRead
  const markReadRef = useRef(markRead)
  markReadRef.current = markRead

  // Mark every article rendered above `index` as read (without opening them)
  const markAboveRead = useCallback((index: number) => {
    let count = 0
    for (let i = 0; i < index; i++) {
      const a = articles[i]
      if (a.seen_at == null && !autoReadIds.has(a.id)) {
        markRead(a.id)
        count++
      }
    }
    if (count > 0) toast(t('toast.markedAboveRead', { count: String(count) }))
  }, [articles, autoReadIds, markRead, t])

  // Mark every loaded article rendered below `index` as read (without opening them)
  const markBelowRead = useCallback((index: number) => {
    let count = 0
    for (let i = index + 1; i < articles.length; i++) {
      const a = articles[i]
      if (a.seen_at == null && !autoReadIds.has(a.id)) {
        markRead(a.id)
        count++
      }
    }
    if (count > 0) toast(t('toast.markedBelowRead', { count: String(count) }))
  }, [articles, autoReadIds, markRead, t])

  const isAutoMarkEnabled = autoMarkRead === 'on'
  const isTouchDevice = useIsTouchDevice()
  const listRef = useRef<HTMLElement>(null)

  // Create the IntersectionObserver once when auto-mark is enabled.
  // The observer instance is kept stable — new article nodes from infinite
  // scroll are added incrementally via a separate effect, avoiding the
  // disconnect/recreate race that caused missed or phantom read events.
  useEffect(() => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (!isAutoMarkEnabled) return

    // Measure actual header height in pixels — iOS Safari rejects rootMargin
    // values containing calc() or env() that getComputedStyle may return.
    const headerEl = document.querySelector('[data-header]') as HTMLElement | null
    const headerH = headerEl ? `${headerEl.offsetHeight}px` : '48px'

    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement
          const articleId = Number(el.dataset.articleId)
          if (!articleId) continue
          if (el.dataset.articleUnread !== '1') continue

          const rootTop = entry.rootBounds?.top ?? 0
          if (entry.boundingClientRect.top < rootTop) {
            markReadRef.current(articleId)
          }
        }
      },
      {
        rootMargin: `-${headerH} 0px 0px 0px`,
        threshold: [0, 1],
      },
    )

    observerRef.current = observer

    // Observe all article nodes already in the DOM
    if (listRef.current) {
      const nodes = listRef.current.querySelectorAll<HTMLElement>('[data-article-id]')
      nodes.forEach(node => observer.observe(node))
    }

    return () => observer.disconnect()
  }, [isAutoMarkEnabled]) // eslint-disable-line react-hooks/exhaustive-deps

  // Incrementally observe new article nodes added by infinite scroll.
  // Uses a MutationObserver to detect inserted DOM nodes so the
  // IntersectionObserver instance stays stable (no disconnect/recreate).
  useEffect(() => {
    const list = listRef.current
    const io = observerRef.current
    if (!list || !io || !isAutoMarkEnabled) return

    const mo = new MutationObserver(mutations => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (!(node instanceof HTMLElement)) continue
          // The node itself might be an article wrapper
          if (node.dataset.articleId) {
            io.observe(node)
          }
          // Or it might contain article wrappers (e.g. fragment insert)
          const children = node.querySelectorAll<HTMLElement>('[data-article-id]')
          children.forEach(child => io.observe(child))
        }
      }
    })

    mo.observe(list, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [isAutoMarkEnabled])

  // Flush remaining batch on unmount or feed/category change
  useEffect(() => {
    return () => {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current)
        flushTimerRef.current = null
      }
      flushBatch()
    }
  }, [feedId, categoryId, flushBatch])

  // Articles opened in the overlay are read there; show them as read right away
  useEffect(() => {
    if (!overlayUrl) return
    const a = rawArticles.find(x => x.url === overlayUrl)
    if (a && a.seen_at == null) {
      setAutoReadIds(prev => (prev.has(a.id) ? prev : new Set(prev).add(a.id)))
    }
  }, [overlayUrl, rawArticles])

  // Mark every article of the current view (Inbox / category / feed) as read
  // The confirmation uses an in-app dialog: native confirm() is unreliable in mobile PWAs
  const [markAllConfirmOpen, setMarkAllConfirmOpen] = useState(false)
  const canMarkAllRead = isInbox || !!feedId || !!categoryId
  const doMarkAllRead = useCallback(async () => {
    setMarkAllConfirmOpen(false)
    try {
      if (feedId) {
        await apiPost(`/api/feeds/${feedId}/mark-all-seen`)
      } else if (categoryId) {
        await apiPost(`/api/categories/${categoryId}/mark-all-seen`)
      } else if (isInbox) {
        const targets = (feedsData?.feeds ?? []).filter(f => !f.disabled && f.type !== 'clip' && f.unread_count > 0)
        await Promise.all(targets.map(f => apiPost(`/api/feeds/${f.id}/mark-all-seen`)))
      } else {
        return
      }
    } catch {
      toast.error(t('articles.loadError'))
      return
    }
    const now = new Date().toISOString()
    for (const a of rawArticles) trackRead(a.id)
    await mutate(
      (pages) => pages?.map(page => ({
        ...page,
        articles: page.articles.map(a => ({ ...a, seen_at: a.seen_at ?? now })),
      })),
      { revalidate: false },
    )
    void globalMutate((key: string) => typeof key === 'string' && key.startsWith('/api/feeds'))
    toast(t('toast.markedAllRead'))
  }, [t, feedId, categoryId, isInbox, feedsData, rawArticles, mutate, globalMutate])

  const markAllRead = useCallback(async () => {
    if (settings.confirmMarkAllRead === 'off') {
      await doMarkAllRead()
      return
    }
    setMarkAllConfirmOpen(true)
  }, [settings.confirmMarkAllRead, doMarkAllRead])

  useImperativeHandle(ref, () => ({
    revalidate: () => mutate(),
    markAllRead,
  }), [mutate, markAllRead])

  // Reset autoReadIds, noFloor, showReadArticles, and keyboard focus when feed/category changes
  useEffect(() => {
    setAutoReadIds(new Set())
    setHiddenIds(isRecentSidebarNavigation() ? getReadIds() : new Set())
    setNoFloor(false)
    setShowReadArticles(false)
    setFocusedItemId(null)
  }, [feedId, categoryId, setFocusedItemId])

  // Sidebar navigation (also when re-selecting the current view): refresh the list and
  // drop the articles that were read in the meantime.
  useEffect(() => {
    if (!isRecentSidebarNavigation()) return
    setHiddenIds(getReadIds())
    void mutate()
    // Start from the top so the first article is not hidden under the header
    window.scrollTo(0, 0)
  }, [location.key, mutate])

  // Apply a change of the "show only unread" setting to the list on screen right away
  const prevUnreadOnlySetting = useRef(unreadOnlySetting)
  useEffect(() => {
    if (prevUnreadOnlySetting.current === unreadOnlySetting) return
    prevUnreadOnlySetting.current = unreadOnlySetting
    if (isInbox) return
    setHiddenIds(unreadOnlySetting === 'on' ? getReadIds() : new Set())
    setShowReadArticles(false)
    void mutate()
  }, [unreadOnlySetting, isInbox, mutate])

  return (
    <main ref={listRef} className="w-full" role={!isGridLayout ? 'listbox' : undefined}>
      {isTouchDevice && <PullToRefresh onRefresh={async () => {
        if (feedId) {
          const result = await startFeedFetch(feedId)
          const name = currentFeed?.name ?? ''
          if (result.error) toast.error(t('toast.fetchError', { name }))
          else if (result.totalNew > 0) toast.success(t('toast.fetchedArticles', { count: String(result.totalNew), name }))
          else toast(t('toast.noNewArticles', { name }))
        } else {
          await mutate()
        }
      }} />}

      {currentFeed && currentFeed.type !== 'clip' && settings.showFeedActivity === 'on' && (
        <FeedMetricsBar feed={currentFeed} />
      )}

      {isLoading && <ArticleListSkeleton layout={layout} showThumbnails={displayConfig.showThumbnails} />}

      {error && (
        <div className="text-center py-12">
          <p className="text-muted mb-2">{t('articles.loadError')}</p>
          <button onClick={() => setSize(1)} className="text-accent text-sm">
            {t('articles.retry')}
          </button>
        </div>
      )}

      {allReadEmpty && !isLoading && (
        <div className="text-center py-12">
          <p className="text-muted mb-3">{t('articles.allRead')}</p>
          <button
            onClick={() => setShowReadArticles(true)}
            className="text-accent text-sm hover:underline"
          >
            {t('articles.showReadArticles')}
          </button>
        </div>
      )}

      {isEmpty && !allReadEmpty && !isLoading && currentFeed && feedId && progress.has(feedId) && (
        <FeedErrorBanner
          lastError={currentFeed.last_error ?? ''}
          feedId={currentFeed.id}
          overridePhase="processing"
        />
      )}

      {isEmpty && !allReadEmpty && !isLoading && !(feedId && progress.has(feedId)) && (
        currentFeed?.last_error ? (
          <FeedErrorBanner
            lastError={currentFeed.last_error}
            feedId={currentFeed.id}
            onMutate={async () => {
              await globalMutate((key: unknown) => typeof key === 'string' && key.startsWith('/api/feeds'))
            }}
            onFetch={currentFeed.type !== 'clip' ? async () => {
              const result = await startFeedFetch(currentFeed.id)
              const name = currentFeed.name
              if (result.error) toast.error(t('toast.fetchError', { name }))
              else if (result.totalNew > 0) { toast.success(t('toast.fetchedArticles', { count: String(result.totalNew), name })); void mutate() }
              else toast(t('toast.noNewArticles', { name }))
            } : undefined}
          />
        ) : (
          <p className="text-muted text-center py-12">{t('articles.empty')}</p>
        )
      )}

      <div className={isGridLayout ? 'grid grid-cols-1 md:grid-cols-2 gap-4 px-4 md:px-6' : ''}>
        {articles.map((article, index) => {
          const isAutoRead = autoReadIds.has(article.id)
          const effectiveArticle = isAutoRead
            ? { ...article, seen_at: article.seen_at ?? new Date().toISOString() }
            : article
          const handleOverlayOpen = articleOpenMode === 'overlay' ? (e: React.MouseEvent<HTMLAnchorElement>) => {
            if (e.metaKey || e.ctrlKey || e.button === 1) return
            e.preventDefault()
            setOverlayUrl(article.url)
          } : undefined
          const markReadIfUnread = () => { if (effectiveArticle.seen_at == null) markRead(article.id) }
          const cardProps = {
            article: effectiveArticle,
            onOpenOriginal: markReadIfUnread,
            layout,
            isFeatured: layout === 'magazine' && index === 0,
            onClick: handleOverlayOpen,
            ...displayConfig,
          }
          const isRead = effectiveArticle.seen_at != null || isReadInSession(article.id)
          const toggleRead = () => { if (isRead) markUnread(article); else markRead(article.id) }
          const isKbFocused = focusedItemId === String(article.id)
          const isRowLayout = layout === 'list' || layout === 'compact'
          const desktopActions = !isTouchDevice && isRowLayout
            ? {
                onToggleBookmark: () => toggleFlag(effectiveArticle, 'bookmark'),
                onToggleLike: () => toggleFlag(effectiveArticle, 'like'),
              }
            : undefined
          const swipeActions = isRowLayout
            ? {
                isRead,
                onToggleRead: toggleRead,
                onToggleBookmark: () => toggleFlag(effectiveArticle, 'bookmark'),
                onToggleLike: () => toggleFlag(effectiveArticle, 'like'),
              }
            : undefined
          const row = (
            <div
              key={article.id}
              data-article-id={article.id}
              data-article-unread={article.seen_at == null && !isAutoRead && !isReadInSession(article.id) ? '1' : '0'}
              aria-selected={isKbFocused || undefined}
              className={layout === 'magazine' && index === 0 ? 'col-span-full' : ''}
              style={isKbFocused ? {
                borderLeft: '2px solid var(--color-accent)',
                backgroundColor: 'color-mix(in srgb, var(--color-accent) 10%, transparent)',
              } : undefined}
              onClick={() => {
                if (!isGridLayout) {
                  setFocusedItemId(String(article.id))
                }
              }}
            >
              {isTouchDevice ? (
                <SwipeableArticleCard {...cardProps} swipeActions={swipeActions} />
              ) : (
                <ArticleCard {...cardProps} actions={desktopActions} />
              )}
            </div>
          )
          // Right-click menu (desktop, list / compact layouts)
          if (!isTouchDevice && isRowLayout) {
            return (
              <ContextMenu key={article.id}>
                <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
                <ContextMenuContent>
                  <ContextMenuItem onSelect={() => { openInBackgroundTab(article.url); markReadIfUnread() }}>
                    <ExternalLink size={16} strokeWidth={1.5} />
                    {t('article.openOriginal')}
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={toggleRead}>
                    {isRead
                      ? <Mail size={16} strokeWidth={1.5} />
                      : <MailOpen size={16} strokeWidth={1.5} />}
                    {isRead ? t('article.markAsUnread') : t('article.markAsRead')}
                  </ContextMenuItem>
                  <UnreadOnlyMenuItems />
                  <ContextMenuSeparator />
                  <ContextMenuItem onSelect={() => markAboveRead(index)} disabled={index === 0}>
                    <CheckCheck size={16} strokeWidth={1.5} />
                    {t('article.markAboveRead')}
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => markBelowRead(index)} disabled={index === articles.length - 1}>
                    <CheckCheck size={16} strokeWidth={1.5} />
                    {t('article.markBelowRead')}
                  </ContextMenuItem>
                  {canMarkAllRead && (
                    <ContextMenuItem onSelect={() => { void markAllRead() }}>
                      <ListChecks size={16} strokeWidth={1.5} />
                      {t('article.markAllReadMenu')}
                    </ContextMenuItem>
                  )}
                </ContextMenuContent>
              </ContextMenu>
            )
          }
          return row
        })}
      </div>

      {hasMore && (
        <div ref={sentinelCallbackRef} className="py-4">
          {isValidating && <ArticleListSkeleton layout={layout} count={2} showThumbnails={displayConfig.showThumbnails} />}
        </div>
      )}

      {!hasMore && hiddenByFloor > 0 && (
        <div className="text-center py-6">
          <button
            onClick={() => setNoFloor(true)}
            className="text-accent text-sm hover:underline"
          >
            {t('articles.showOlder', { count: String(hiddenByFloor) })}
          </button>
        </div>
      )}

      {/* Mark-all-read button at the end of the list */}
      {!hasMore && articles.length > 0 && canMarkAllRead && (
        <div className="flex justify-center py-6">
          <button
            type="button"
            onClick={() => { void markAllRead() }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border text-sm text-muted hover:text-text hover:bg-hover transition-colors"
          >
            <CheckCheck size={16} strokeWidth={1.5} />
            {t('articles.markAllRead')}
          </button>
        </div>
      )}

      {markAllConfirmOpen && (
        <ConfirmDialog
          title={t('articles.markAllRead')}
          message={t('articles.markAllReadConfirm')}
          confirmLabel={t('articles.markAllRead')}
          focusConfirm
          onConfirm={() => { void doMarkAllRead() }}
          onCancel={() => setMarkAllConfirmOpen(false)}
        />
      )}

      {/* Scroll spacer: ensures the last article can scroll past the header for auto-mark-read */}
      {!hasMore && articles.length > 0 && isAutoMarkEnabled && !isCollectionView && (
        <div
          className="flex flex-col items-center justify-end select-none"
          style={{ minHeight: 'calc(100vh - var(--header-height))' }}
        >
          {settings.mascot !== 'off' && (
            <>
              <div>
                <Mascot choice={settings.mascot} />
              </div>
              <p className="text-muted/40 text-xs mt-4 pb-4">{t('articles.allCaughtUp')}</p>
            </>
          )}
        </div>
      )}

      <ArticleOverlay articleUrl={overlayUrl} onClose={() => {
        setOverlayUrl(null)
        escapeDebounceRef.current = true
        setTimeout(() => { escapeDebounceRef.current = false }, 100)
      }} />
    </main>
  )
})

function ArticleListSkeleton({ layout = 'list', count = 3, showThumbnails = true }: { layout?: LayoutName; count?: number; showThumbnails?: boolean }) {
  if (layout === 'compact') {
    return (
      <>
        {Array.from({ length: count * 2 }).map((_, i) => (
          <div key={i} className="border-b border-border py-1.5 px-4 md:px-6">
            <div className="flex items-center gap-2">
              <div className="w-2.5 shrink-0" />
              <Skeleton className="h-3.5 flex-1" />
              <Skeleton className="h-3 w-12 shrink-0" />
            </div>
          </div>
        ))}
      </>
    )
  }

  if (layout === 'card') {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 px-4 md:px-6">
        {Array.from({ length: count * 2 }).map((_, i) => (
          <div key={i} className="border border-border rounded-lg overflow-hidden">
            {showThumbnails && <Skeleton className="w-full aspect-video" />}
            <div className="p-3 space-y-1.5">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <div className="flex items-center gap-1 mt-1">
                <Skeleton className="w-3 h-3 shrink-0" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (layout === 'magazine') {
    return (
      <>
        {/* Hero skeleton */}
        <div className="border border-border rounded-lg overflow-hidden mb-4 mx-4 md:mx-6">
          {showThumbnails && <Skeleton className="w-full aspect-video" />}
          <div className="p-4 space-y-2">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
            <div className="flex items-center gap-1 mt-1">
              <Skeleton className="w-3.5 h-3.5 shrink-0" />
              <Skeleton className="h-3 w-28" />
            </div>
          </div>
        </div>
        {/* Small card skeletons */}
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="flex gap-3 border-b border-border py-2 px-4 md:px-6">
            {showThumbnails && <Skeleton className="w-12 h-12 shrink-0" />}
            <div className="flex-1 min-w-0 space-y-1.5">
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <div className="flex items-center gap-1 mt-0.5">
                <Skeleton className="w-3 h-3 shrink-0" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
          </div>
        ))}
      </>
    )
  }

  // Default: list layout
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="border-b border-border py-3 px-4 md:px-6">
          <div className="flex items-center gap-2">
            <div className="w-3 shrink-0" />
            <div className="flex-1 min-w-0 space-y-1.5">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <div className="flex items-center gap-1 mt-0.5">
                <Skeleton className="w-3.5 h-3.5 shrink-0" />
                <Skeleton className="h-3 w-28" />
              </div>
            </div>
            {showThumbnails && <Skeleton className="w-16 h-16 shrink-0" />}
          </div>
        </div>
      ))}
    </>
  )
}
