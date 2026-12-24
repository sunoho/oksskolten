import { useState } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import { toast } from 'sonner'
import { useI18n } from '../../lib/i18n'
import { fetcher, apiPut, apiDelete, ApiError } from '../../lib/fetcher'

/** Paste the mute list JSON copied from Hatena: {"users": ["name", ...]} */
export function HatenaMuteSettings() {
  const { t } = useI18n()
  const { data, mutate } = useSWR<{ count: number }>('/api/hatena/ignore-users', fetcher, { revalidateOnMount: true })
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const refreshComments = () => globalMutate((key: unknown) => typeof key === 'string' && key.startsWith('/api/hatena/comments'))

  async function handleSave() {
    if (busy || !text.trim()) return
    setBusy(true)
    try {
      const body = await apiPut('/api/hatena/ignore-users', { json: text }) as { count?: number }
      setText('')
      await mutate({ count: body.count ?? 0 }, { revalidate: false })
      void refreshComments()
      toast.success(t('settings.hatenaMuteSaved', { count: String(body.count ?? 0) }))
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) toast.error(t('settings.hatenaMuteInvalid'))
      else toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleClear() {
    if (busy) return
    setBusy(true)
    try {
      await apiDelete('/api/hatena/ignore-users')
      await mutate({ count: 0 }, { revalidate: false })
      void refreshComments()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h2 className="text-base font-semibold text-text mb-4">{t('settings.hatenaMute')}</h2>
      <p className="text-xs text-muted mb-4">{t('settings.hatenaMuteDesc')}</p>

      <div className="space-y-4">
        <p className="text-sm text-text">{t('settings.hatenaMuteCount', { count: String(data?.count ?? 0) })}</p>
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder={'{"users":["user1","user2"]}'}
          spellCheck={false}
          rows={6}
          className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-xs font-mono text-text placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-accent"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={!text.trim() || busy}
            className="px-4 py-1.5 text-sm rounded-lg bg-accent text-white disabled:opacity-40"
          >
            {t('settings.hatenaSave')}
          </button>
          {!!data?.count && (
            <button type="button" onClick={handleClear} disabled={busy} className="px-3 py-1.5 text-sm rounded-lg border border-border text-muted hover:text-text">
              {t('settings.hatenaMuteClear')}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
