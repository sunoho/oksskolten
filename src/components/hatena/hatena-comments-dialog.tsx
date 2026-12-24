import useSWR from 'swr'
import { ExternalLink } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog'
import { useI18n } from '../../lib/i18n'
import { fetcher } from '../../lib/fetcher'
import { hatenaEntryUrl } from '../../lib/hatena'

interface CommentsResponse {
  count: number
  entry_url: string | null
  comments: Array<{ user: string; comment: string; timestamp: string; stars: StarCounts }>
}

type StarCounts = { yellow: number; green: number; red: number; blue: number; purple: number }

// Display order and colors of the stars
const STAR_STYLES: Array<{ key: keyof StarCounts; color: string }> = [
  { key: 'green', color: '#00d300' },
  { key: 'red', color: '#ff003e' },
  { key: 'blue', color: '#00a1de' },
  { key: 'purple', color: '#b400c0' },
  { key: 'yellow', color: '#ffb948' },
]

/** ★★★ for up to 10 stars, ★12★ beyond that */
function formatStars(n: number): string {
  return n > 10 ? `★${n}★` : '★'.repeat(n)
}

function formatTime(ts: string): string {
  if (!ts) return ''
  const d = new Date(ts.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? '' : '+09:00'))
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleDateString()
}

/** Small overlay window listing the public bookmark comments of an article URL */
export function HatenaCommentsDialog({ url, open, onOpenChange }: { url: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  const { data, error, isLoading } = useSWR<CommentsResponse>(
    open ? `/api/hatena/comments?url=${encodeURIComponent(url)}` : null,
    fetcher,
    { revalidateIfStale: true, dedupingInterval: 60_000 },
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-0 gap-0 flex flex-col max-h-[80vh] overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3 border-b border-border">
          <DialogTitle className="text-base">
            {t('hatena.commentsTitle')}
            {data && <span className="ml-2 text-sm font-normal text-muted">{t('hatena.users', { count: String(data.count) })}</span>}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('hatena.commentsTitle')}</DialogDescription>
          <a
            href={data?.entry_url || hatenaEntryUrl(url)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-accent hover:underline w-fit"
          >
            {t('hatena.openOnHatena')}
            <ExternalLink className="w-3 h-3" />
          </a>
        </DialogHeader>
        <div className="overflow-y-auto overscroll-contain px-5 py-3 min-h-[120px]">
          {isLoading && <p className="text-sm text-muted py-6 text-center">{t('hatena.loading')}</p>}
          {error && <p className="text-sm text-muted py-6 text-center">{t('hatena.commentsError')}</p>}
          {data && data.comments.length === 0 && <p className="text-sm text-muted py-6 text-center">{t('hatena.noComments')}</p>}
          {data && data.comments.length > 0 && (
            <ul className="divide-y divide-border">
              {data.comments.map((c, i) => (
                <li key={`${c.user}-${i}`} className="py-3 flex gap-3">
                  <img
                    src={`https://cdn.profile-image.st-hatena.com/users/${encodeURIComponent(c.user)}/profile.png`}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full shrink-0 bg-hover object-cover"
                  />
                  <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 text-xs text-muted">
                    <a
                      href={`https://b.hatena.ne.jp/${encodeURIComponent(c.user)}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-text hover:text-accent"
                    >
                      {c.user}
                    </a>
                    <span>{formatTime(c.timestamp)}</span>
                  </div>
                  <p className="text-sm text-text mt-1 whitespace-pre-wrap break-words">{c.comment}</p>
                  {STAR_STYLES.some(s => c.stars[s.key] > 0) && (
                    <p className="text-sm mt-1 break-all">
                      {STAR_STYLES.filter(s => c.stars[s.key] > 0).map(s => (
                        <span key={s.key} style={{ color: s.color }} aria-label={`${s.key} ${c.stars[s.key]}`}>{formatStars(c.stars[s.key])}</span>
                      ))}
                    </p>
                  )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
