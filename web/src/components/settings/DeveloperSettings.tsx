import { SettingsDisclosure } from './SettingsDisclosure.js'
import {SettingsSwitch} from './SettingsControls.js'
import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { sendNativeMessage } from '../../services/api/nativeBridge.js'
import { Button } from '../base/Button.js'
import styles from './ModelSettings.module.css'
import logStyles from './DeveloperSettings.module.css'

type Entry = { time:number; area:string; event:string; detail?:string; status?:number; code?:number; bytes?:number; elapsedMs?:number; operation?:string; method?:string; span?:number; trace?:number; frames?:number; lastDataAgoMs?:number }
type Snapshot = { enabled:boolean; entries:Entry[]; revision?:number; unchanged?:boolean; storedBytes?:number; maxBytes?:number }
const pageSize=120
const blank:Snapshot = {enabled:false,entries:[]}
const getStatus = async (knownRevision?:number):Promise<Snapshot> => {
  const value = await sendNativeMessage({op:'diagnosticStatus',...(knownRevision!==undefined&&{knownRevision})}) as Snapshot | null
  if (!value || typeof value.enabled!=='boolean' || (value.unchanged!==true && !Array.isArray(value.entries))) throw new Error('diagnostic-status')
  return value
}
const badEvents=new Set(['parseFailed','stageFailed','failed','transportFailure','httpFailure','rejectedRequest','pageFailed',
  'processTerminated','redirectBlocked','scriptError','unhandledRejection','streamStopped','replayFailed'])
const replayErrors=new Set(['replayMissing','replayInvalidCursor','replayBridgeFailed'])
const isError=(entry:Entry)=>badEvents.has(entry.event)||(entry.status??0)>=400||
  (entry.event==='streamRecovery'&&replayErrors.has(entry.detail??''))
const summary=(entry:Entry)=>[
  entry.operation,entry.method,(entry.span??entry.trace)!==undefined?"#"+(entry.span??entry.trace):undefined,entry.detail,entry.status!==undefined?'HTTP '+entry.status:undefined,entry.code!==undefined?'code '+entry.code:undefined,
  entry.bytes!==undefined?entry.bytes+' B':undefined,entry.elapsedMs!==undefined?entry.elapsedMs+' ms':undefined,
  entry.frames!==undefined?'frames '+entry.frames:undefined,
  entry.lastDataAgoMs!==undefined?'last data '+entry.lastDataAgoMs+' ms ago':undefined,
].filter(Boolean).join(' · ')

export const DeveloperSettings = () => {
  const t=useTranslate()
  const [snapshot,setSnapshot]=useState(blank)
  const [ready,setReady]=useState(false)
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const [confirmClear,setConfirmClear]=useState(false)
  const [onlyErrors,setOnlyErrors]=useState(false)
  const [visibleRows,setVisibleRows]=useState(pageSize)
  const revision=useRef<number|undefined>(undefined)
  const applySnapshot=(value:Snapshot)=>{
    if(value.unchanged)return
    revision.current=value.revision
    setSnapshot(value)
  }
  useEffect(()=>{
    let live=true
    void getStatus().then(value=>{if(live){applySnapshot(value);setReady(true)}}).catch(()=>{if(live)setFailed(true)})
    return ()=>{live=false}
  },[])
  useEffect(()=>{
    if(!snapshot.enabled || busy) return
    let live=true, refreshing=false
    const timer=window.setInterval(()=>{
      if(refreshing||document.visibilityState==='hidden')return
      refreshing=true
      void getStatus(revision.current).then(value=>{if(live)applySnapshot(value)}).catch(()=>{}).finally(()=>{refreshing=false})
    },5000)
    return ()=>{live=false;window.clearInterval(timer)}
  },[snapshot.enabled,busy])
  const action=async(op:'diagnosticSetEnabled'|'diagnosticClear'|'diagnosticExport'|'refresh',enabled?:boolean)=>{
    setBusy(true)
    setFailed(false)
    setConfirmClear(false)
    try {
      if(op!=='refresh' && await sendNativeMessage({op,...(op==='diagnosticSetEnabled'&&{enabled})})!==true)throw new Error('diagnostic-action')
      if(op!=='diagnosticExport')applySnapshot(await getStatus())
      if(op==='diagnosticClear')setVisibleRows(pageSize)
      setReady(true)
    } catch {setFailed(true)}
    finally {setBusy(false)}
  }
  const entries=snapshot.entries.filter(entry=>!onlyErrors||isError(entry)).reverse()
  const budget = snapshot.maxBytes!==undefined && snapshot.storedBytes!==undefined
    ? (snapshot.storedBytes/1000).toFixed(1)+' kB / '+(snapshot.maxBytes/1_000_000)+' MB'
    : undefined
  return <section className={styles.section} data-testid="developer-settings">
    <SettingsDisclosure heading={t('developerMode')} data-testid="developer-mode-group">
    <label className={styles.connectionCard}>
      <span className={styles.modelIdentity}>
        <strong>{t('developerMode')}</strong>
        <span className={styles.detail} id="developer-retention">{t('developerModeDetail')}</span>
      </span>
      <SettingsSwitch aria-label={t('developerMode')}
        aria-describedby="developer-retention" checked={snapshot.enabled} disabled={!ready||busy}
        onChange={e=>void action('diagnosticSetEnabled',e.currentTarget.checked)} />
    </label>
    {failed&&!ready&&<Button variant="outlined" size="m" disabled={busy} onClick={()=>void action('refresh')}>{t('developerRefresh')}</Button>}
    </SettingsDisclosure>
    {failed&&<p className={styles.detail} role="alert">{t('developerLogError')}</p>}
    {snapshot.enabled&&<SettingsDisclosure heading={t('developerLogs')} detail={budget} data-testid="developer-log-group">
      <section className={logStyles.panel} aria-label={t('developerLogs')}>
    <p className={styles.detail}>{t('developerPrivacy')}</p>
      <div className={logStyles.actions}>
        <label className={logStyles.filter}><SettingsSwitch checked={onlyErrors} onChange={e=>{setOnlyErrors(e.currentTarget.checked);setVisibleRows(pageSize)}} />{t('developerErrorsOnly')}</label>
        <Button variant="outlined" size="m" disabled={busy} onClick={()=>void action('refresh')}>{t('developerRefresh')}</Button>
        <Button variant="outlined" size="m" disabled={busy||snapshot.entries.length===0} onClick={()=>void action('diagnosticExport')}>{t('developerExport')}</Button>
        <Button variant="dangerOutlined" size="m" disabled={busy||snapshot.entries.length===0} onClick={()=>setConfirmClear(!confirmClear)}>{t('developerClear')}</Button>
      </div>
      {confirmClear&&<div className={logStyles.actions}>
        <span>{t('developerClearConfirm')}</span>
        <Button variant="dangerOutlined" size="m" onClick={()=>void action('diagnosticClear')}>{t('developerClearAccept')}</Button>
        <Button variant="outlined" size="m" onClick={()=>setConfirmClear(false)}>{t('cancel')}</Button>
      </div>}
      {entries.length ? <ol className={logStyles.entries} tabIndex={0} aria-label={t('developerLogs')}>
        {entries.slice(0,visibleRows).map((entry,i)=><li key={entry.time+':'+i} className={isError(entry)?logStyles.failure:undefined}>
          <time dateTime={new Date(entry.time).toISOString()}>{new Date(entry.time).toLocaleString()}</time>
          <div><strong>{entry.area}.{entry.event}</strong> {summary(entry)&&<code>{summary(entry)}</code>}</div>
        </li>)}
      </ol> : <p className={styles.detail}>{t('developerLogsEmpty')}</p>}
      {visibleRows<entries.length&&<Button variant="outlined" size="m" onClick={()=>setVisibleRows(count=>count+pageSize)}>{t('developerLoadMore')}</Button>}
    </section>
    </SettingsDisclosure>}
  </section>
}
