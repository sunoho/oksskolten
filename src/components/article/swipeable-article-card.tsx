import { useRef, useState } from 'react'
import { motion, animate, useMotionValue, useTransform, type PanInfo } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Bookmark, ThumbsUp } from 'lucide-react'
import { ArticleCard, type ArticleDisplayConfig } from './article-card'
import { articleUrlToPath } from '../../lib/url'
import { useI18n } from '../../lib/i18n'
import type { ArticleListItem } from '../../../shared/types'
import type { LayoutName } from '../../data/layouts'

export interface SwipeActions {
  onMarkRead: () => void
  onToggleBookmark: () => void
  onToggleLike: () => void
}

interface SwipeableArticleCardProps extends ArticleDisplayConfig {
  article: ArticleListItem
  layout?: LayoutName
  isFeatured?: boolean
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void
  /** List / compact layouts: right-to-left = mark as read, left-to-right = reveal actions */
  swipeActions?: SwipeActions
  onOpenOriginal?: () => void
}

const SWIPE_THRESHOLD = 80
const VELOCITY_THRESHOLD = 500
/** Width of the revealed action panel (compact layout) */
const ACTION_WIDTH = 104
/** How far the card may travel to the left (compact layout) */
const MARK_WIDTH = 96
const SPRING = { type: 'spring', stiffness: 500, damping: 40 } as const

export function SwipeableArticleCard({
  article,
  layout,
  isFeatured,
  dateMode,
  indicatorStyle,
  showUnreadIndicator,
  showThumbnails,
  onClick: onClickProp,
  swipeActions,
  onOpenOriginal,
}: SwipeableArticleCardProps) {
  const navigate = useNavigate()
  const { t } = useI18n()
  const x = useMotionValue(0)
  const isDragging = useRef(false)
  const [revealed, setRevealed] = useState(false)
  const compactMode = (layout === 'compact' || layout === 'list') && !!swipeActions

  // Background indicator opacity based on drag distance
  const leftOpacity = useTransform(x, [-SWIPE_THRESHOLD, 0], [1, 0])
  const markOpacity = useTransform(x, [-MARK_WIDTH * 0.6, 0], [1, 0])
  const actionsOpacity = useTransform(x, [0, ACTION_WIDTH * 0.5], [0, 1])

  const snapTo = (value: number) => { void animate(x, value, SPRING) }

  const closeActions = () => {
    setRevealed(false)
    snapTo(0)
  }

  const handleDragEnd = (_: unknown, info: PanInfo) => {
    const { offset, velocity } = info
    // Release the flag on the next tick so the click that may follow a drag is ignored
    setTimeout(() => { isDragging.current = false }, 0)

    if (compactMode && swipeActions) {
      if (revealed) {
        if (offset.x < -24 || velocity.x < -VELOCITY_THRESHOLD) closeActions()
        else snapTo(ACTION_WIDTH)
        return
      }
      // Right-to-left → mark as read (without opening)
      if (offset.x < -SWIPE_THRESHOLD * 0.75 || velocity.x < -VELOCITY_THRESHOLD) {
        swipeActions.onMarkRead()
        snapTo(0)
        return
      }
      // Left-to-right → reveal read-later / like buttons
      if (offset.x > SWIPE_THRESHOLD * 0.6 || velocity.x > VELOCITY_THRESHOLD) {
        setRevealed(true)
        snapTo(ACTION_WIDTH)
        return
      }
      snapTo(0)
      return
    }

    // Left swipe → open article
    if (offset.x < -SWIPE_THRESHOLD || velocity.x < -VELOCITY_THRESHOLD) {
      void navigate(articleUrlToPath(article.url))
      return
    }
  }

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    // Let browser handle Cmd+Click, Ctrl+Click natively (open in new tab)
    if (e.metaKey || e.ctrlKey || e.button === 1) return
    e.preventDefault()
    if (isDragging.current) return
    // While the action panel is open, a tap just closes it
    if (revealed) { closeActions(); return }
    if (onClickProp) { onClickProp(e) }
    else { void navigate(articleUrlToPath(article.url)) }
  }

  const bookmarked = !!article.bookmarked_at
  const liked = !!article.liked_at
  const actionBtn = 'w-11 h-11 rounded-full flex items-center justify-center transition-colors'

  return (
    <div className="relative overflow-hidden select-none" data-no-drawer-swipe={compactMode ? '' : undefined}>
      {compactMode && swipeActions ? (
        <>
          {/* Right-to-left background (mark as read) */}
          <motion.div
            className="absolute inset-0 flex items-center justify-end pr-5 gap-1.5 bg-accent/20 text-accent text-xs font-medium"
            style={{ opacity: markOpacity }}
          >
            <Check className="w-4 h-4" />
            {t('article.markRead')}
          </motion.div>
          {/* Left-to-right background (read later / like) */}
          <motion.div
            className="absolute inset-y-0 left-0 flex items-center justify-evenly bg-bg-subtle"
            style={{ opacity: actionsOpacity, width: ACTION_WIDTH }}
          >
            <button
              type="button"
              aria-label={bookmarked ? t('article.removeBookmark') : t('article.addBookmark')}
              aria-pressed={bookmarked}
              onClick={() => { swipeActions.onToggleBookmark(); closeActions() }}
              className={`${actionBtn} ${bookmarked ? 'text-accent bg-accent/15' : 'text-muted'}`}
            >
              <Bookmark className="w-5 h-5" fill={bookmarked ? 'currentColor' : 'none'} />
            </button>
            <button
              type="button"
              aria-label={liked ? t('article.removeLike') : t('article.addLike')}
              aria-pressed={liked}
              onClick={() => { swipeActions.onToggleLike(); closeActions() }}
              className={`${actionBtn} ${liked ? 'text-accent bg-accent/15' : 'text-muted'}`}
            >
              <ThumbsUp className="w-5 h-5" fill={liked ? 'currentColor' : 'none'} />
            </button>
          </motion.div>
        </>
      ) : (
        /* Left swipe background (open article) */
        <motion.div
          className="absolute inset-0 flex items-center justify-end pr-6 bg-accent/20"
          style={{ opacity: leftOpacity }}
        >
          <ArrowRight className="w-5 h-5 text-accent" />
        </motion.div>
      )}

      {/* Draggable card */}
      <motion.div
        style={{ x }}
        drag="x"
        dragConstraints={compactMode ? { left: -MARK_WIDTH, right: ACTION_WIDTH } : { left: 0, right: 0 }}
        dragSnapToOrigin={!compactMode}
        dragElastic={compactMode ? 0.1 : 0.3}
        dragMomentum={!compactMode}
        onDragStart={() => { isDragging.current = true }}
        onDragEnd={handleDragEnd}
        className="relative bg-bg"
      >
        <ArticleCard
          article={article}
          layout={layout}
          isFeatured={isFeatured}
          dateMode={dateMode}
          indicatorStyle={indicatorStyle}
          showUnreadIndicator={showUnreadIndicator}
          showThumbnails={showThumbnails}
          onClick={handleClick}
          onOpenOriginal={onOpenOriginal}
        />
      </motion.div>
    </div>
  )
}
