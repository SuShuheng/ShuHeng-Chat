import { SettingsSelect } from './SettingsSelect.js'
import { useState } from 'react'
import {
  bindingKey, effortChoices, getProviderCatalogModel, MAX_CONTEXT_LIMIT, setModelCapabilities,
  useModelCatalog, type ModelBinding,
} from '../../services/models/catalog.js'
import { Button } from '../base/Button.js'
import { useModelText } from './modelStrings.js'
import ui from './ModelSettings.module.css'

type Vision = 'auto' | 'on' | 'off'
const visionValue = (value?: boolean): Vision => value === undefined ? 'auto' : value ? 'on' : 'off'
export const ModelCapabilitiesEditor = ({ binding, onSaved }: { binding: ModelBinding; onSaved: () => void }) => {
  const t = useModelText()
  const state = useModelCatalog()
  const override = state.overrides[bindingKey(binding)]
  const detected = getProviderCatalogModel(state,binding)
  const [vision, setVision] = useState<Vision>(() => visionValue(override?.supportsVision))
  const [automaticEffort,setAutomaticEffort] = useState(override?.efforts === undefined)
  const [enabled, setEnabled] = useState(() => {
    const levels = new Set<string>(override?.efforts ?? detected?.efforts ?? effortChoices.filter(e => e !== 'off'))
    if (override?.canDisableThinking ?? detected?.canDisableThinking) levels.add('off')
    else levels.delete('off')
    return levels
  })
  const detectedEfforts = [...(detected?.canDisableThinking ? ['off'] : []),
    ...(detected?.efforts ?? []).filter(e => e !== 'off')]
  const [context, setContext] = useState(override?.contextLimit?.toString() ?? '')
  const [invalid, setInvalid] = useState(false)
  const formattedLimit = detected?.contextLimit?.toLocaleString()
  const save = () => {
    const input = context.trim()
    if (input && (!/^\d+$/.test(input) || Number(input) < 1 || Number(input) > MAX_CONTEXT_LIMIT)) {
      setInvalid(true); return
    }
    if (setModelCapabilities(binding, {
      supportsVision: vision === 'auto' ? undefined : vision === 'on',
      efforts: automaticEffort ? undefined : effortChoices.filter(level => enabled.has(level)),
      canDisableThinking: automaticEffort ? undefined : enabled.has('off'),
      contextLimit: input ? Number(input) : undefined,
    })) onSaved()
    else setInvalid(true)
  }
  return <form className={ui.capabilities} aria-label={t('modelCapabilities')}
    onSubmit={event => { event.preventDefault(); save() }}>
    <label className={ui.field}>{t('vision')}
      <SettingsSelect aria-label={t('vision')} value={vision} onValueChange={picked => setVision(picked as Vision)}>
        <option value="auto">{t('capabilityAutomatic')}</option>
        <option value="on">{t('visionSupported')}</option>
        <option value="off">{t('visionUnsupported')}</option>
      </SettingsSelect>
    </label>
    {vision === 'auto' ? <p className={ui.detail}>
      {t(detected?.supportsVision === true ? 'detectedImageSupport' :
        detected?.supportsVision === false ? 'detectedNoImageSupport' : 'detectedUnknownImageSupport')}
    </p> : null}
    <label className={ui.field}>{t('capabilityEffort')}
      <SettingsSelect aria-label={t('capabilityEffort')} value={automaticEffort ? 'auto' : 'manual'}
        onValueChange={picked => setAutomaticEffort(picked === 'auto')}>
        <option value="auto">{t('capabilityAutomatic')}</option>
        <option value="manual">{t('capabilityCustom')}</option>
      </SettingsSelect>
    </label>
    {!automaticEffort ? <fieldset className={ui.effortOptions}>
      <legend>{t('supportedEffort')}</legend>
      {effortChoices.map(level => <label key={level}>
        <input type="checkbox" checked={enabled.has(level)} onChange={event => {
          const next = new Set(enabled)
          if (event.currentTarget.checked) next.add(level)
          else next.delete(level)
          setEnabled(next)
        }} />{level === 'off' ? `off · ${t('effortOff')}` : level}
      </label>)}
    </fieldset> : detectedEfforts.length ? <p className={ui.detail}>{detectedEfforts.join(' / ')}</p> : null}
    {!automaticEffort && !enabled.size ? <p className={ui.detail}>{t('effortNone')}</p> : null}
    <label className={ui.field}>{t('capabilityContext')}
      <input aria-label={t('capabilityContext')} inputMode="numeric" value={context} maxLength={9}
        placeholder={formattedLimit ?? t('capabilityAutomatic')} aria-invalid={invalid || undefined}
        onChange={event => { setContext(event.currentTarget.value); setInvalid(false) }} />
    </label>
    <p className={ui.detail}>{t('contextHint')}</p>
    {invalid ? <p className={ui.detail} role="alert">{t('contextInvalid')}</p> : null}
    <div className={ui.row}>
      <Button type="submit" size="m">{t('saveCapabilities')}</Button>
      {override ? <Button size="m" variant="outlined" onClick={() => { if (setModelCapabilities(binding, {})) onSaved() }}>
        {t('resetCapabilities')}
      </Button> : null}
    </div>
  </form>
}
