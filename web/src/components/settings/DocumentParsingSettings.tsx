import { SettingsDisclosure } from './SettingsDisclosure.js'
import {revealSettingSecret} from '../../services/api/nativeBridge.js'
import {SettingsSwitch,SettingsSecret} from './SettingsControls.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useCallback, useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { hasMinerUToken, saveMinerUToken, setDocumentParsing, setMinerUMode, useDocumentParsing } from '../../services/chat/documentParsing.js'
import { Button } from '../base/Button.js'
import styles from './ModelSettings.module.css'

export const DocumentParsingSettings = () => {
  const t = useTranslate()
  const {enabled,mode} = useDocumentParsing()
  const revealToken=useCallback(()=>revealSettingSecret('mineru'),[])
  const [saved,setSaved] = useState(false)
  const [token,setToken] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(false)
  useEffect(()=>{
    let active=true
    void hasMinerUToken().then(value=>{if(active)setSaved(value)}).catch(()=>{})
    return ()=>{active=false}
  },[])
  const save=async()=>{
    if(busy || !token.trim())return
    setBusy(true)
    setError(false)
    try {
      if(!(await saveMinerUToken(token.trim())))setError(true)
      else {setSaved(true);setToken('')}
    } catch {setError(true)}
    finally{setBusy(false)}
  }
  return <section className={styles.section} data-testid="document-parsing-settings">
    <SettingsDisclosure heading={t('settingsDocumentParsing')} data-testid="document-parsing-group">
    <label className={styles.connectionCard}>
      <span className={styles.modelIdentity}>
        <strong>{t('documentEnable')}</strong>
        <span className={styles.detail} id="mineru-details">{t(mode==='light'?'documentLimits':'documentPrecisionLimits')}</span>
      </span>
      <SettingsSwitch aria-label={t('documentEnable')}
        aria-describedby="mineru-details mineru-privacy" checked={enabled}
        onChange={event=>setDocumentParsing(event.currentTarget.checked)} />
    </label>
    {enabled&&<label className={styles.field}>
      {t('documentModeLabel')}
      <SettingsSelect value={mode} onValueChange={picked =>{setToken('');setError(false);setMinerUMode(picked==='precise'?'precise':'light')}}>
        <option value="light">{t('documentProvider')}</option>
        <option value="precise">{t('documentPrecision')}</option>
      </SettingsSelect>
    </label>}
    {enabled&&mode==='precise'&&<div className={styles.section}>
      <label className={styles.field}>
        {t('documentTokenLabel')}
        <SettingsSecret autoComplete="off" spellCheck={false} value={token} onChange={e=>setToken(e.currentTarget.value)}
          saved={saved} loadSecret={revealToken}
          placeholder={t(saved?'documentTokenSaved':'documentTokenRequired')} />
      </label>
      <div className={styles.row}>
        <Button variant="outlined" size="m" disabled={busy||!token.trim()} onClick={()=>void save()}>{t('documentTokenSave')}</Button>
        <span className={styles.detail} role="status">{t(error?'documentTokenSaveError':saved?'documentTokenSaved':'documentTokenRequired')}</span>
      </div>
    </div>}
    <p className={styles.detail} id="mineru-privacy">{t('documentPrivacy')}</p>
    <p className={styles.detail}>{t(mode==='light'?'documentOutput':'documentPrecisionOutput')}</p>
    </SettingsDisclosure>
  </section>
}
