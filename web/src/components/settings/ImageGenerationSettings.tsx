import { SettingsDisclosure } from './SettingsDisclosure.js'
import { SettingsSwitch } from './SettingsControls.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useState } from 'react'
import { isAndroid, isNative } from '../../services/api/nativeBridge.js'
import { Button } from '../base/Button.js'
import { listMagpieImages } from '../../services/models/magpieImageBridge.js'
import {
  DEFAULT_IMAGE_MODEL, IMAGE_SIZES, setImageBackgroundRecovery, setImageModel, setImageResolution, useImageSettings, validImageModel,
} from '../../services/models/imageSettings.js'
import { useImageSettingsLabels } from './imageSettingsLabels.js'
import ui from './ModelSettings.module.css'

type Model = { id: string; name: string }
type Status = 'syncing' | 'synced' | 'empty' | 'unavailable' | 'saved' | 'invalidID'

export const ImageGenerationSettings = ({direct = false} = {}) => {
  const t = useImageSettingsLabels()
  const model = useImageSettings(state => state.model)
  const size = useImageSettings(state => state.size)
  const backgroundRecovery = useImageSettings(state => state.backgroundRecovery === true)
  const [directory, setDirectory] = useState<Model[]>([])
  const [manual, setManual] = useState('')
  const [status, setStatus] = useState<Status>()
  const [opened, setOpened] = useState(false)
  const detectedDefault = directory.some(item => item.id === DEFAULT_IMAGE_MODEL)
  const modelListed = directory.some(item => item.id === model)
  const busy = status === 'syncing'

  const sync = async () => {
    if (busy) return
    setStatus('syncing')
    try {
      const results = await listMagpieImages()
      const rows = new Map<string,Model>()
      for (const item of results) {
        if (item && typeof item.id === 'string' && validImageModel(item.id)) {
          rows.set(item.id,{ id:item.id, name: typeof item.name === 'string' && item.name.trim() ?
            item.name.trim().slice(0,100) : item.id })
        }
      }
      setDirectory([...rows.values()])
      setStatus(rows.size ? 'synced' : 'empty')
    } catch {
      setStatus('unavailable')
    }
  }

  return <SettingsDisclosure heading={t('heading')} open={direct || undefined} detail="Magpie" data-testid="image-generation-group">
    <p className={ui.detail}>{t('description')}</p>
    <label className={ui.field}>{t('model')}
      <SettingsSelect aria-label={t('model')} value={model} onValueChange={picked => {
        if (setImageModel(picked)) setStatus('saved')
      }}>
        <option value={DEFAULT_IMAGE_MODEL}>
          GPT Image ({DEFAULT_IMAGE_MODEL}){detectedDefault ? '' : ' · ' + t('builtin')}
        </option>
        {model !== DEFAULT_IMAGE_MODEL && !modelListed ? <option value={model}>{model} · {t('current')}</option> : null}
        {directory.filter(item => item.id !== DEFAULT_IMAGE_MODEL).map(item =>
          <option key={item.id} value={item.id}>{item.name}{item.id === item.name ? '' : ' (' + item.id + ')'}</option>)}
      </SettingsSelect>
    </label>
    <div className={ui.row}>
      <Button variant="outlined" size="m" disabled={busy} onClick={() => { void sync() }}>
        {t(busy ? 'syncing' : 'sync')}
      </Button>
      {status && status !== 'invalidID' ? <span role="status" className={ui.detail}>{t(status)}</span> : null}
    </div>
    <SettingsDisclosure heading={t('manual')} open={opened} onToggle={event => setOpened(event.currentTarget.open)}>
      <form onSubmit={event => {
        event.preventDefault()
        if (setImageModel(manual)) { setStatus('saved'); setManual(''); setOpened(false) }
        else setStatus('invalidID')
      }}>
        <label className={ui.field}>{t('manualID')}
          <input aria-label={t('manualID')} maxLength={256} value={manual} placeholder={DEFAULT_IMAGE_MODEL}
            spellCheck={false} autoCapitalize="none" autoComplete="off" aria-invalid={status === 'invalidID' || undefined}
            onChange={event => { setManual(event.target.value); if (status === 'invalidID') setStatus(undefined) }} />
        </label>
        {status === 'invalidID' ? <p className={ui.detail} role="alert">{t('invalidID')}</p> : null}
        <div className={ui.row} style={{ marginTop: 8 }}>
          <Button size="m" type="submit" disabled={!manual.trim()}>{t('apply')}</Button>
        </div>
      </form>
    </SettingsDisclosure>
    <label className={ui.field}>{t('resolution')}
      <SettingsSelect aria-label={t('resolution')} value={size ?? ''} onValueChange={picked => setImageResolution(picked)}>
        <option value="">{t('auto')}</option>
        {IMAGE_SIZES.map((item,index) => <option value={item} key={item}>
          {t(index === 0 ? 'square' : index === 1 ? 'landscape' : 'portrait')}
        </option>)}
      </SettingsSelect>
    </label>
    <p className={ui.detail}>{t('sizeNote')}</p>
    <div className={ui.row}>
      <span>{t('thinking')}</span>
      <span className={ui.badge}>{t('modelDefault')}</span>
    </div>
    <p className={ui.detail}>{t('noThinkingOptions')}</p>
    {isNative && !isAndroid && <div>
      <label className={ui.row}><span>{t('backgroundRecovery')}</span>
        <SettingsSwitch checked={backgroundRecovery}
          onChange={event=>setImageBackgroundRecovery(event.target.checked)}/>
      </label>
      <p className={ui.detail}>{t('backgroundRecoveryNote')}</p>
    </div>}
  </SettingsDisclosure>
}
