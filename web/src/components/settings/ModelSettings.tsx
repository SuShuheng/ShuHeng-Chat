import { SettingsDisclosure } from './SettingsDisclosure.js'
import {revealSettingSecret} from '../../services/api/nativeBridge.js'
import {SettingsSecret} from './SettingsControls.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useCallback, useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  addManualModel, favoriteModel, getDefaultBinding, getCatalogModel, listConnectionModels, probeModel, sameBinding, saveModelConnection,
  startModelCatalog, syncConnection, useModelCatalog, type Connection,
} from '../../services/models/catalog.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { OfficialKeyEditor, ProviderSettings } from './ProviderSettings.js'
import { ModelCapabilitiesEditor } from './ModelCapabilitiesEditor.js'
import { useModelText } from './modelStrings.js'
import { MagpieJoin } from './MagpieJoin.js'
import ui from './ModelSettings.module.css'

const protocols = [
  ['completions', 'OpenAI Chat Completions'], ['responses', 'OpenAI Responses'], ['messages', 'Anthropic Messages'],
] as const
const groups = ['official', 'magpie', 'custom'] as const
type Group = typeof groups[number]
type Status = 'done' | 'synced' | 'nonGenOK' | 'unverified' | 'failed' | 'checked' | 'manualBad' | 'chooseReplacement' | 'capabilitiesSaved'
const normalizeBase = (raw: string) => {
  try {
    const url = new URL(raw.trim())
    return url.origin + url.pathname.replace(/\/+$/, '') + url.search + url.hash
  } catch { return raw.trim() }
}
export const ModelSettings = ({ focusOfficialKey = false }: { focusOfficialKey?: boolean }) => {
  const t = useModelText()
  const tr = useTranslate()
  const state = useModelCatalog()
  const [providersOpen, setProvidersOpen] = useState(false)
  const [group, setGroup] = useState<Group | undefined>(focusOfficialKey ? 'official' : undefined)
  const [selection, setSelection] = useState('')
  const [adding, setAdding] = useState(false)
  const [joinRevision, setJoinRevision] = useState(0)
  useEffect(() => { void startModelCatalog() }, [])
  if (!state.ready) return state.attempted ? <ProviderSettings /> : <p role="status">{t('working')}</p>
  const groupName = (kind: Group) => kind === 'official' ? tr('providerOfficial') : kind === 'magpie' ? 'Magpie API' : t('custom')
  const connections = group ? state.connections.filter(item => item.kind === group) : []
  const current = connections.find(item => item.id === selection) ?? connections[0]
  const count = (items: Connection[]) => items.reduce((n, c) => n + listConnectionModels(state, c.id).length, 0)
  return <section className={ui.section}>
    <h2>{t('models')}</h2>
    {!group ? <SettingsDisclosure heading={t('providersSection')} data-testid="model-providers-group" open={providersOpen}
      onToggle={event => setProvidersOpen(event.currentTarget.open)}>
      <p className={ui.detail}>{t('listGuide')}</p>
      {groups.map(kind => {
        const entries = state.connections.filter(item => item.kind === kind)
        const configured = entries.some(item => kind === 'official' ? item.hasKey : item.base)
        return <button type="button" key={kind} className={ui.connectionCard}
          onClick={() => { setGroup(kind); setSelection(''); setAdding(false) }}>
          <strong>{groupName(kind)}</strong>
          <span className={ui.badge}>{configured ? t('configured') : t('notConfigured')} · {count(entries)} {t('models')} ›</span>
        </button>
      })}
    </SettingsDisclosure> : <>
      <div className={ui.row}>
        <Button variant="outlined" size="m" onClick={() => { setProvidersOpen(true); setGroup(undefined); setSelection(''); setAdding(false) }}>‹ {t('back')}</Button>
        <h3>{groupName(group)}</h3>
      </div>
      {connections.length > 1 ? <label className={ui.field}>{t('providerName')}
        <SettingsSelect value={adding ? '' : current?.id ?? ''} onValueChange={picked => { setSelection(picked); setAdding(false) }}>
          {adding ? <option value="">{t('addConnection')}</option> : null}
          {connections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </SettingsSelect>
      </label> : null}
      {group === 'official' ? <SettingsDisclosure heading={t('connectionSection')} data-testid="model-official-connection" open={focusOfficialKey || !current?.hasKey}>
        <p className={ui.detail}>{t('officialNote')}</p>
        {current ? <OfficialKeyEditor draft={{ mode:'official', officialModel:'deepseek-flash', customModel:'', base:'', format:'messages', hasKey:current.hasKey }}
          onSaved={() => void startModelCatalog(true)} /> : null}
      </SettingsDisclosure> : <>
        {group === 'custom' && current && !adding ? <Button size="m" variant="outlined" onClick={() => setAdding(true)}>{t('addConnection')}</Button> : null}
        {group === 'magpie' ? <MagpieJoin original={current} onSaved={id => {
          setSelection(id); setAdding(false); setJoinRevision(n => n + 1)
        }} /> : null}
        {group === 'magpie' ?
          <ConnectionEditor key={(current?.id ?? group) + ':' + joinRevision} kind={group} original={current}
            onSaved={id => { setSelection(id); setAdding(false) }} /> :
          <SettingsDisclosure key={adding?'new':current?.id} heading={t('connectionSection')} data-testid="model-custom-connection" open={adding || !current}>
            <ConnectionEditor key={adding ? 'new' : (current?.id ?? group)} kind={group} original={adding ? undefined : current}
              onSaved={id => { setSelection(id); setAdding(false) }} />
          </SettingsDisclosure>}
      </>}
      {current && !adding && (group === 'official' || current.base) ? <Directory key={current.id} connection={current} /> : null}
    </>}
  </section>
}
const ConnectionEditor = ({ kind, original, onSaved }: {
  kind: 'magpie' | 'custom'; original?: Connection; onSaved: (id:string) => void;
}) => {
  const t = useModelText()
  const [label, setLabel] = useState(original?.label ?? (kind === 'magpie' ? 'Magpie' : ''))
  const [base, setBase] = useState(original?.base ?? '')
  const [format, setFormat] = useState(original?.format ?? 'completions')
  const [secret, setSecret] = useState('')
  const [advanced, setAdvanced] = useState(!original?.base)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Status>()
  const moved = Boolean(original?.base && normalizeBase(original.base) !== normalizeBase(base))
  const revealKey=useCallback(()=>revealSettingSecret('connection',original?.id),[original?.id])
  const dirty = !original?.base || label.trim() !== original.label || base.trim() !== original.base || format !== original.format || !!secret.trim()
  const save = async () => {
    if (busy || !dirty || !base.trim() || !label.trim()) return
    setBusy(true)
    setResult(undefined)
    try {
      const item = await saveModelConnection({
        id: original?.id,
        kind, label: label.trim(), base: base.trim(), format, secret,
      })
      setBase(item.base)
      setSecret('')
      setResult('done')
      onSaved(item.id)
    } catch { setResult('failed') }
    finally { setBusy(false) }
  }
  const inputs = <>
    {kind === 'magpie' && !original?.base ? <p className={ui.detail}>{t('baseHint')}</p> : null}
    <label className={ui.field}>{t('baseLabel')}
      <input type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
        placeholder="https://gateway.example.com/v1" required maxLength={2048} disabled={busy} value={base}
        onChange={event => { setBase(event.target.value); setResult(undefined) }} />
    </label>
    <label className={ui.field}>{t('protocol')}
      <SettingsSelect aria-label={t('protocol')} disabled={busy} value={format} onValueChange={picked => setFormat(picked as typeof format)}>
        {protocols.map(([value,text]) => <option key={value} value={value}>{text}</option>)}
      </SettingsSelect>
    </label>
    <label className={ui.field}>{t('providerName')}
      <input type="text" required autoComplete="off" maxLength={128} value={label} disabled={busy}
        onChange={event => setLabel(event.target.value)} />
    </label>
  </>
  return <form className={ui.card} onSubmit={event => { event.preventDefault(); void save() }}>
    {kind === 'magpie' ? <SettingsDisclosure heading={t('advanced')} open={advanced} onToggle={event => setAdvanced(event.currentTarget.open)}>{inputs}
    </SettingsDisclosure> : inputs}
    <label className={ui.field}>{t('key')}
      <SettingsSecret autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={8192}
        saved={original?.hasKey&&!moved} loadSecret={revealKey}
        placeholder={original?.hasKey ? t('replaceKey') : t('noKey')}
        value={secret} disabled={busy} onChange={event => { setSecret(event.target.value); setResult(undefined) }} />
    </label>
    {moved && original?.hasKey && !secret.trim() ? <p className={ui.detail}>{t('reuseKeyNote')}</p> : null}
    <div className={ui.row}>
      <Button type="submit" size="m" disabled={busy || !dirty || !base.trim() || !label.trim()}>{t(busy ? 'working' : 'save')}</Button>
      {result ? <span className={ui.detail} role="status">{t(result)}</span> : null}
    </div>
  </form>
}
const Directory = ({ connection }: { connection: Connection }) => {
  const t = useModelText()
  const state = useModelCatalog()
  const [filter, setFilter] = useState('')
  const [manualID, setManualID] = useState('')
  const [probe, setProbe] = useState<string>()
  const [editingCapabilities, setEditingCapabilities] = useState<string>()
  const [result, setResult] = useState<Status>()
  const [busy, setBusy] = useState(false)
  const current = getDefaultBinding()
  const directory = listConnectionModels(state, connection.id)
  const retained = state.favorites.filter(item => item.connectionId === connection.id && !directory.some(entry => entry.id === item.modelId))
    .map(item => ({ id:item.modelId, label:item.label }))
  const all = [...directory, ...retained]
  const models = all.filter(item => (item.id + ' ' + (item.label ?? '')).toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()))
  const check = async (intent: 'test' | 'sync') => {
    if (busy) return
    setBusy(true)
    setResult(undefined)
    try { await syncConnection(connection.id); setResult(intent === 'test' ? 'nonGenOK' : 'synced') }
    catch { setResult('unverified') }
    finally { setBusy(false) }
  }
  const sendProbe = async () => {
    if (!probe || busy) return
    const modelId = probe
    setProbe(undefined)
    setBusy(true)
    setResult(undefined)
    try { await probeModel(connection.id, modelId); setResult('checked') }
    catch { setResult('failed') }
    finally { setBusy(false) }
  }
  return <SettingsDisclosure heading={t('directory')} detail={String(all.length)} data-testid="model-directory-group">
    <div className={ui.row}>
      <Button size="m" variant="outlined" disabled={busy || (connection.kind === 'official' && !connection.hasKey)} onClick={() => void check('test')}>{t('test')}</Button>
      <Button size="m" variant="outlined" disabled={busy || (connection.kind === 'official' && !connection.hasKey)} onClick={() => void check('sync')}>{t('sync')}</Button>
    </div>
    {busy || result ? <span className={ui.detail} role="status">{t(busy ? 'working' : result!)}</span> : null}
    {connection.kind !== 'official' ? <form className={ui.row} onSubmit={event => {
      event.preventDefault()
      if (addManualModel(connection.id,manualID)) { setManualID(''); setFilter(''); setResult(undefined) }
      else setResult('manualBad')
    }}>
      <label className={ui.field + ' ' + ui.flex}>{t('manual')}
        <input maxLength={256} value={manualID} autoComplete="off" autoCapitalize="none" spellCheck={false}
          placeholder="model-id" onChange={event => setManualID(event.target.value)} />
      </label>
      <Button type="submit" size="m" variant="outlined" disabled={!manualID.trim()}>{t('add')}</Button>
    </form> : null}
    {all.length ? <input className={ui.filter} aria-label={t('filter')} placeholder={t('filter')} value={filter}
      onChange={event => setFilter(event.target.value)} /> : null}
    {models.length ? <ul className={ui.models}>{models.map(model => {
      const item = { connectionId: connection.id, modelId: model.id, label: model.label,
        providerLabel: connection.label, contextLimit: 'contextLimit' in model ? model.contextLimit as number | undefined : undefined }
      const favored = state.favorites.some(f => sameBinding(f,item))
      const effective = getCatalogModel(state,item)
      const editing = editingCapabilities === model.id
      return <li key={model.id}>
        <div className={ui.row + ' ' + ui.modelRow}>
          <div className={ui.modelIdentity}>
            <strong>{model.label ?? model.id}</strong>
            {model.label && model.label !== model.id ? <code>{model.id}</code> : null}
            {effective?.supportsVision || effective?.contextLimit ? <span className={ui.badge}>
              {[effective.supportsVision ? t('visionSupported') : '', effective.contextLimit ?
                effective.contextLimit.toLocaleString() + ' tokens' : ''].filter(Boolean).join(' · ')}
            </span> : null}
          </div>
          <Button size="m" variant="outlined" aria-pressed={favored} onClick={() => {
            if (favored && sameBinding(item,current)) setResult('chooseReplacement')
            else { favoriteModel(item,!favored); setResult(undefined) }
          }}>
            {t(favored ? 'unfavorite' : 'favorite')}
          </Button>
          <Button size="m" variant="outlined" aria-expanded={editing} onClick={() => setEditingCapabilities(editing ? undefined : model.id)}>
            {t('modelCapabilities')}
          </Button>
          {result === 'unverified' || result === 'nonGenOK' || result === 'failed' ? <Button size="m" variant="outlined"
            disabled={busy || (connection.kind === 'official' && !connection.hasKey)} onClick={() => setProbe(model.id)}>{t('paidTest')}</Button> : null}
        </div>
        {editing ? <ModelCapabilitiesEditor key={model.id} binding={item}
          onSaved={() => { setEditingCapabilities(undefined); setResult('capabilitiesSaved') }} /> : null}
      </li>
    })}</ul> : <p className={ui.detail}>{t('noDirectory')}</p>}
    {probe ? <Modal title={t('confirmTitle')} onClose={() => setProbe(undefined)} footer={<div className={ui.row}>
      <Button size="m" variant="outlined" autoFocus onClick={() => setProbe(undefined)}>{t('cancel')}</Button>
      <Button size="m" onClick={() => void sendProbe()}>{t('sendProbe')}</Button>
    </div>}><p>{t('confirmNote')}</p><code>{probe}</code></Modal> : null}
  </SettingsDisclosure>
}
