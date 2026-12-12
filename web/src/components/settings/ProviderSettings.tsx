import { SettingsDisclosure } from './SettingsDisclosure.js'
import {SettingsSecret} from './SettingsControls.js'
import { useCallback, useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { revealSettingSecret,  getKeyDeviceLabel, getProviderConfig, getProviderKeyStatus, saveOfficialKey, saveProviderConfig, useNativeProvider, type ProviderDraft, type ProviderConfig } from '../../services/api/nativeBridge.js'
import { copyText } from '../../utils/clipboard.js'
import { Button } from '../base/Button.js'
import { Select } from '../base/Select.js'
import styles from './Settings.module.css'
import ui from './ProviderSettings.module.css'

export const ProviderSettings = () => {
  const t = useTranslate()
  const [config, setConfig] = useState<ProviderConfig>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    void getProviderConfig().then(value => { if (live) setConfig(value) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [])
  return config ? (
    <>
      <OfficialKeyEditor draft={config} />
      <ProviderEditor config={config} />
    </>
  ) :
    <p role="status" className={failed ? styles.error : styles.description}>{t(failed ? 'providerLoadError' : 'providerLoading')}</p>
}

const ProviderEditor = ({ config }: { config: ProviderConfig }) => {
  const t = useTranslate()
  const { hasKey: initialHasKey, ...initialDraft } = config
  const [draft, setDraft] = useState<ProviderDraft>(initialDraft)
  const [saved, setSaved] = useState(initialDraft)
  const scopeFor = (value: ProviderDraft) => value.mode === 'official' ? 'official' : 'custom:' + value.base.trim()
  const [keyInfo, setKeyInfo] = useState({ scope: scopeFor(initialDraft), hasKey: initialHasKey })
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'saved' | 'error'>()
  const custom = draft.mode === 'custom'
  const revealCustom=useCallback(()=>revealSettingSecret('activeCustom'),[])
  const scope = scopeFor(draft)
  const hasKey = keyInfo.scope === scope && keyInfo.hasKey
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      void getProviderKeyStatus(draft).then(({ hasKey }) => { if (live) setKeyInfo({ scope, hasKey }) }).catch(() => {})
    }, 180)
    return () => { live = false; clearTimeout(timer) }
  }, [draft, scope])
  const edit = (value: Partial<ProviderDraft>) => {
    if (value.mode !== undefined || value.base !== undefined) setSecret('')
    setDraft({ ...draft, ...value })
    setResult(undefined)
  }
  const changed = Object.keys(draft).some(k => draft[k as keyof ProviderDraft] !== saved[k as keyof ProviderDraft])
  const submit = async () => {
    if (busy || (!changed && !secret.trim())) return
    setBusy(true)
    setResult(undefined)
    try {
      const { hasKey, ...updated } = await saveProviderConfig(draft, custom ? secret : '')
      setDraft(updated)
      setSaved(updated)
      setKeyInfo({ scope: scopeFor(updated), hasKey })
      setSecret('')
      setResult('saved')
    } catch {
      setResult('error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className={ui.form} onSubmit={e => { e.preventDefault(); void submit() }}>
      <div className={ui.row}>
        <span>{t('providerMode')}</span>
        <Select ariaLabel={t('providerMode')} disabled={busy} value={draft.mode}
          options={[{ value: 'official', label: t('providerOfficial') }, { value: 'custom', label: t('providerCustom') }]}
          onChange={mode => edit({ mode: mode as ProviderDraft['mode'] })} />
      </div>
      {custom ? <>
        <div className={ui.row}>
          <span>{t('providerProtocol')}</span>
          <Select ariaLabel={t('providerProtocol')} disabled={busy} value={draft.format}
            options={[{ value: 'messages', label: 'Anthropic Messages' }, { value: 'completions', label: 'OpenAI Chat Completions' },
              { value: 'responses', label: 'OpenAI Responses' }]}
            onChange={format => edit({ format: format as ProviderDraft['format'] })} />
        </div>
        <label className={ui.field}>{t('providerBase')}
          <input type="url" required inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
            maxLength={2048} placeholder="https://example.com/v1" value={draft.base} disabled={busy}
            onChange={e => edit({ base: e.target.value })} />
        </label>
        <label className={ui.field}>{t('providerModelID')}
          <input required autoCapitalize="none" autoComplete="off" spellCheck={false}
            maxLength={256} placeholder="model-id" value={draft.customModel} disabled={busy}
            onChange={e => edit({ customModel: e.target.value })} />
        </label>
        <p className={styles.description}>{t('providerCustomNote')}</p>
      </> : <div className={ui.row}>
        <span>{t('providerModel')}</span>
        <Select ariaLabel={t('providerModel')} disabled={busy} value={draft.officialModel}
          options={[{ value: 'deepseek-flash', label: 'DeepSeek Flash' }, { value: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' }]}
          onChange={officialModel => edit({ officialModel })} />
      </div>}
      {custom && <label className={ui.field}>{t('providerKey')}
        <SettingsSecret autoCapitalize="none" autoComplete="off" spellCheck={false}
          maxLength={8192} value={secret} disabled={busy}
          saved={hasKey&&scopeFor(saved)===scope} loadSecret={revealCustom}
          placeholder={t(hasKey ? 'providerKeySaved' : 'providerKeyEmpty')}
          onChange={e => { setSecret(e.target.value); setResult(undefined) }} />
      </label>}
      <p className={styles.description}>{t('providerKeyNote')}</p>
      <div className={ui.actions}>
        <Button type="submit" size="m" disabled={busy || (!changed && !secret.trim())} aria-busy={busy}>
          {t('providerSave')}
        </Button>
        {result && <span role="status" className={result === 'error' ? styles.error : styles.description}>
          {t(result === 'saved' ? 'providerSaved' : 'providerSaveError')}
        </span>}
      </div>

    </form>
  )
}

/** The official service key lives in its own scope and never changes the selected chat provider. */
export const OfficialKeyEditor = ({ draft, onSaved }: { draft: ProviderConfig; onSaved?: () => void }) => {
  const t = useTranslate()
  const revealOfficial=useCallback(()=>revealSettingSecret('official'),[])
  const ready = useNativeProvider(state => state.status?.officialKeyReady)
  const [savedLocally, setSavedLocally] = useState(false)
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'saved' | 'error'>()
  const hasKey = ready ?? (savedLocally || (draft.mode === 'official' && draft.hasKey))
  const submit = async () => {
    if (busy || !secret.trim()) return
    setBusy(true)
    setResult(undefined)
    try {
      const { hasKey: _hasCurrentKey, ...provider } = draft
      await saveOfficialKey(provider, secret)
      setSecret('')
      setSavedLocally(true)
      setResult('saved')
      onSaved?.()
    } catch {
      setResult('error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className={ui.form} aria-label={t('officialKeyConfigure')} onSubmit={event => { event.preventDefault(); void submit() }}>
      <label className={ui.field}>
        {t('officialKeyConfigure')}
        <SettingsSecret autoCapitalize="none" autoComplete="off" spellCheck={false}
          maxLength={8192} value={secret} disabled={busy}
          saved={hasKey} loadSecret={revealOfficial}
          placeholder={t(hasKey ? 'providerKeySaved' : 'providerKeyEmpty')}
          onChange={event => { setSecret(event.target.value); setResult(undefined) }} />
      </label>
      <p className={styles.description}>{t('officialKeyEditNote')}</p>
      <div className={ui.actions}>
        <Button type="submit" size="m" disabled={busy || !secret.trim()} aria-busy={busy}>
          {t('officialKeySave')}
        </Button>
        {result && <span role="status" className={result === 'error' ? styles.error : styles.description}>
          {t(result === 'saved' ? 'providerSaved' : 'providerSaveError')}
        </span>}
      </div>
      <OfficialKeySetup />
    </form>
  )
}

const OfficialKeySetup = () => {
  const t = useTranslate()
  const [device, setDevice] = useState('')
  const [fallback, setFallback] = useState('iPhone')
  const [copied, setCopied] = useState<boolean>()
  const name = '书蘅 Chat-' + (device.trim() || fallback)
  useEffect(() => {
    let live = true
    void getKeyDeviceLabel().then(value => {
      if (live && (value === 'iPhone' || value === 'iPad')) setFallback(value)
    }).catch(() => {})
    return () => { live = false }
  }, [])
  return (
    <SettingsDisclosure heading={t('providerKeySetup')}>
      <label className={ui.field}>
        {t('providerKeyDevice')}
        <input type="text" placeholder={fallback} maxLength={32} value={device}
          autoComplete="off" spellCheck={false}
          onChange={event => { setDevice(event.target.value); setCopied(undefined) }} />
      </label>
      <div className={ui.actions}>
        <code>{name}</code>
        <Button type="button" size="m" variant="outlined" onClick={async () => setCopied(await copyText(name))}>
          {t('providerKeyCopyName')}
        </Button>
        {copied !== undefined && <span role="status" className={styles.description}>
          {t(copied ? 'providerKeyNameCopied' : 'providerKeyNameCopyFailed')}
        </span>}
      </div>
      <a className={ui.link} href="https://platform.deepseek.com/api_keys" rel="noreferrer">{t('providerKeyLink')}</a>
      <p className={styles.description}>{t('providerKeySetupDetails')}</p>
      <p className={styles.description}>{t('providerKeySetupScope')}</p>
    </SettingsDisclosure>
  )
}
