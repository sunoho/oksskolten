import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import useSWR, { mutate as globalMutate } from 'swr'
import { Check, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n } from '../../lib/i18n'
import { Input } from '../ui/input'
import { fetcher, apiPost } from '../../lib/fetcher'
import type { HatenaStatus } from '../../lib/hatena'

interface HatenaConfig extends HatenaStatus {
  consumerKey: string
}

export function HatenaSettings() {
  const { t } = useI18n()
  const [searchParams, setSearchParams] = useSearchParams()
  const { data: config, mutate } = useSWR<HatenaConfig>('/api/hatena/config', fetcher, { revalidateOnMount: true })
  const [consumerKey, setConsumerKey] = useState<string | null>(null)
  const [consumerSecret, setConsumerSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const callbackUrl = `${window.location.origin}/api/hatena/callback`

  // Result of the OAuth round trip (?hatena=ok|error)
  useEffect(() => {
    const result = searchParams.get('hatena')
    if (!result) return
    if (result === 'ok') toast.success(t('settings.hatenaOk'))
    else toast.error(t('settings.hatenaError'))
    const next = new URLSearchParams(searchParams)
    next.delete('hatena')
    setSearchParams(next, { replace: true })
    void mutate()
    void globalMutate('/api/hatena/status')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- run once on arrival from Hatena

  if (!config) return null

  const displayKey = consumerKey ?? config.consumerKey
  const isDirty = consumerKey !== null || consumerSecret !== ''

  async function refresh() {
    await mutate()
    void globalMutate('/api/hatena/status')
  }

  async function handleSave() {
    if (busy) return
    setBusy(true)
    try {
      const body: Record<string, string> = {}
      if (consumerKey !== null) body.consumerKey = consumerKey
      if (consumerSecret) body.consumerSecret = consumerSecret
      await apiPost('/api/hatena/config', body)
      setConsumerKey(null)
      setConsumerSecret('')
      await refresh()
      toast.success(t('settings.hatenaSaved'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setBusy(false)
    }
  }

  async function handleConnect() {
    if (busy) return
    setBusy(true)
    try {
      const res = await apiPost('/api/hatena/connect', { origin: window.location.origin }) as { url: string }
      window.location.href = res.url
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('settings.hatenaError'))
      setBusy(false)
    }
  }

  async function handleDisconnect() {
    if (busy) return
    setBusy(true)
    try {
      await apiPost('/api/hatena/disconnect')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  async function handleVisibility(isPrivate: boolean) {
    if (isPrivate === config?.private) return
    await mutate({ ...config!, private: isPrivate }, { revalidate: false })
    try {
      await apiPost('/api/hatena/config', { private: isPrivate })
      await refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
      void mutate()
    }
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(callbackUrl)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const visibilityBtn = (active: boolean) =>
    `px-3 py-1.5 text-sm rounded-lg border transition-colors ${active ? 'border-accent text-accent bg-hover' : 'border-border text-muted hover:text-text'}`

  return (
    <section>
      <h2 className="text-base font-semibold text-text mb-4">{t('settings.hatena')}</h2>
      <p className="text-xs text-muted mb-4">{t('settings.hatenaDesc')}</p>

      <div className="space-y-4">
        <div>
          <label className="block text-xs text-muted mb-1">{t('settings.hatenaCallback')}</label>
          <div className="flex gap-2">
            <Input readOnly value={callbackUrl} className="font-mono text-xs" />
            <button type="button" onClick={handleCopy} className="px-3 rounded-lg border border-border text-muted hover:text-text" aria-label="copy">
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs text-muted mb-1">{t('settings.hatenaConsumerKey')}</label>
          <Input value={displayKey} onChange={e => setConsumerKey(e.target.value)} autoComplete="off" spellCheck={false} />
        </div>
        <div>
          <label className="block text-xs text-muted mb-1">{t('settings.hatenaConsumerSecret')}</label>
          <Input
            type="password"
            value={consumerSecret}
            onChange={e => setConsumerSecret(e.target.value)}
            placeholder={config.configured ? t('settings.hatenaSecretSet') : ''}
            autoComplete="new-password"
          />
        </div>
        <button
          type="button"
          onClick={handleSave}
          disabled={!isDirty || busy}
          className="px-4 py-1.5 text-sm rounded-lg bg-accent text-white disabled:opacity-40"
        >
          {t('settings.hatenaSave')}
        </button>

        <div className="flex items-center gap-3 pt-2">
          <span className="text-sm text-text">
            {config.connected
              ? t('settings.hatenaConnectedAs', { user: config.user || '—' })
              : t('settings.hatenaNotConnected')}
          </span>
          {config.connected ? (
            <button type="button" onClick={handleDisconnect} disabled={busy} className="px-3 py-1.5 text-sm rounded-lg border border-border text-muted hover:text-text">
              {t('settings.hatenaDisconnect')}
            </button>
          ) : (
            <button type="button" onClick={handleConnect} disabled={!config.configured || busy} className="px-3 py-1.5 text-sm rounded-lg bg-accent text-white disabled:opacity-40">
              {t('settings.hatenaConnect')}
            </button>
          )}
        </div>

        <div>
          <label className="block text-xs text-muted mb-1.5">{t('settings.hatenaVisibility')}</label>
          <div className="flex gap-2">
            <button type="button" className={visibilityBtn(!config.private)} onClick={() => void handleVisibility(false)} aria-pressed={!config.private}>
              {t('settings.hatenaPublic')}
            </button>
            <button type="button" className={visibilityBtn(config.private)} onClick={() => void handleVisibility(true)} aria-pressed={config.private}>
              {t('settings.hatenaPrivate')}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
