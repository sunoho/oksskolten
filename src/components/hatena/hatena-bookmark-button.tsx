import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import useSWR from 'swr'
import { toast } from 'sonner'
import { BookmarkPlus, BookmarkCheck, Loader2 } from 'lucide-react'
import { ActionChip } from '../ui/action-chip'
import { useI18n } from '../../lib/i18n'
import { fetcher, apiPost, apiDelete } from '../../lib/fetcher'
import { bumpHatenaCount, useHatenaStatus } from '../../lib/hatena'

/** One-click Hatena Bookmark via the API (adds, or removes if already bookmarked) */
export function HatenaBookmarkButton({ url, onAdded }: { url: string; onAdded?: () => void }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { data: status } = useHatenaStatus()
  const [busy, setBusy] = useState(false)
  const key = status?.connected ? `/api/hatena/bookmark?url=${encodeURIComponent(url)}` : null
  const { data: mine, mutate } = useSWR<{ bookmarked: boolean }>(key, fetcher)
  const bookmarked = !!mine?.bookmarked

  async function handleClick() {
    if (busy) return
    if (!status?.connected) {
      toast.error(t('hatena.notConnected'), {
        action: { label: t('hatena.openSettings'), onClick: () => { void navigate('/settings/hatena') } },
      })
      return
    }
    setBusy(true)
    try {
      if (bookmarked) {
        await apiDelete(`/api/hatena/bookmark?url=${encodeURIComponent(url)}`)
        await mutate({ bookmarked: false }, { revalidate: false })
        bumpHatenaCount(url, -1)
        toast(t('hatena.removed'))
      } else {
        await apiPost('/api/hatena/bookmark', { url })
        await mutate({ bookmarked: true }, { revalidate: false })
        bumpHatenaCount(url, 1)
        onAdded?.()
        toast.success(status.private ? t('hatena.addedPrivate') : t('hatena.addedPublic'))
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      toast.error(msg.includes('expired') ? t('hatena.expired') : t('hatena.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ActionChip
      active={bookmarked}
      onClick={handleClick}
      aria-label={bookmarked ? t('hatena.removeTooltip') : t('hatena.addTooltip')}
      tooltip={bookmarked ? t('hatena.removeTooltip') : t('hatena.addTooltip')}
    >
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : bookmarked ? <BookmarkCheck className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
      <span className="font-semibold">B!</span>
    </ActionChip>
  )
}
