import { useHatenaCount } from '../../lib/hatena'

/** Hatena Bookmark count, shown next to the date in article rows. Hidden while 0 / unknown. */
export function HatenaCount({ url, className = '' }: { url: string; className?: string }) {
  const count = useHatenaCount(url)
  if (!count) return null
  return (
    <span
      className={`shrink-0 mr-1.5 font-semibold tabular-nums ${className}`}
      style={{ color: '#00a4de' }}
      title={`はてなブックマーク ${count}`}
    >
      {count}
      <span className="text-[0.85em] ml-px">B!</span>
    </span>
  )
}
