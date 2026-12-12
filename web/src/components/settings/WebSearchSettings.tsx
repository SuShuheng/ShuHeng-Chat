import { SettingsDisclosure } from './SettingsDisclosure.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { useModelCatalog } from '../../services/models/catalog.js'
import { useNativeProvider } from '../../services/api/nativeBridge.js'
import { searchModes, setSearchGateway, setSearchMode, useSearchRouting } from '../../services/chat/searchRouting.js'
import { Button } from '../base/Button.js'
import { useModelText } from './modelStrings.js'
import styles from './ModelSettings.module.css'

const copy = {
  follow: ['settingsSearchFollow', 'settingsSearchFollowDescription'],
  deepseek: ['settingsSearchDeepSeek', 'settingsSearchDeepSeekDescription'],
  magpie: ['settingsSearchMagpie', 'settingsSearchMagpieDescription'],
} satisfies Record<(typeof searchModes)[number], [TranslationKey, TranslationKey]>

export const WebSearchSettings = ({showModels}:{showModels:()=>void})=>{
  const t=useTranslate()
  const tm=useModelText()
  const mode=useSearchRouting(s=>s.mode)
  const gatewayId=useSearchRouting(s=>s.gatewayId)
  const all=useModelCatalog(s=>s.connections)
  const magpie=all.filter(c=>c.kind==='magpie')
  const official=useNativeProvider(s=>s.status?.officialKeyReady===true)
  const unavailable=mode==='deepseek'&&!official || mode==='magpie'&&
    (gatewayId ? !magpie.some(c=>c.id===gatewayId&&c.hasKey) : !magpie.some(c=>c.hasKey))
  return <section className={styles.section} data-testid="web-search-settings">
    <SettingsDisclosure heading={t('settingsSearchSource')} data-testid="search-routing-group">
    <p className={styles.detail}>{t('settingsSearchIntro')}</p>
    <div role="radiogroup" aria-label={t('settingsSearchSource')} className={styles.section}>
      {searchModes.map(value=><label key={value} className={styles.connectionCard}>
        <span className={styles.modelIdentity}>
          <strong>{t(copy[value][0])}</strong>
          <span id={'search-mode-'+value} className={styles.detail}>{t(copy[value][1])}</span>
        </span>
        <input type="radio" name="search-mode" value={value} aria-label={t(copy[value][0])}
          aria-describedby={'search-mode-'+value} checked={mode===value} onChange={()=>setSearchMode(value)} />
      </label>)}
    </div>
    {mode==='magpie'&&(magpie.length>1||gatewayId)&&<label className={styles.field}>
      {t('settingsSearchGateway')}
      <SettingsSelect value={gatewayId??''} onValueChange={picked =>setSearchGateway(picked)}>
        <option value="">{t('settingsSearchGatewayAuto')}</option>
        {gatewayId&&!magpie.some(c=>c.id===gatewayId)&&<option value={gatewayId} disabled>{t('settingsSearchGatewayMissing')}</option>}
        {magpie.map(c=><option key={c.id} value={c.id} disabled={!c.hasKey}>{c.label}</option>)}
      </SettingsSelect>
    </label>}
    {unavailable&&<div className={styles.row}>
      <p className={styles.detail} role="status">{t(mode==='deepseek'?'settingsSearchDeepSeekMissing':'settingsSearchGatewayMissing')}</p>
      <Button variant="outlined" size="m" onClick={showModels}>{tm('models')}</Button>
    </div>}
    <p className={styles.detail}>{t('settingsSearchPrivacy')}</p>
    </SettingsDisclosure>
  </section>
}
