import { SettingsSelect } from './SettingsSelect.js'
import { SettingsDisclosure } from './SettingsDisclosure.js'
import {useCallback,useEffect,useRef,useState} from 'react'
import {useTranslate,type TranslationKey} from '../../i18n/index.js'
import {hasChatSync,requestChatSync,saveSyncPrefs,syncConnection,useChatSync,validateSyncConnection,changeSyncEndpoint,revealSyncSecret,type SyncConnection} from '../../services/chat/sync/runtime.js'
import {intervalSeconds,type Interval} from '../../services/chat/sync/protocol.js'
import {openSettings} from './settingsDialogState.js'
import styles from './ChatSyncSettings.module.css'
import {SettingsSecret,SettingsSwitch} from './SettingsControls.js'

const phases={idle:'davIdle',checking:'davChecking',upload:'davUpload',download:'davDownload',committing:'davCommit',
  synced:'davSynced',partial:'davPartial',offline:'davOffline',failed:'davFailed'} as const
const problems:Partial<Record<string,TranslationKey>>={
  'dav-recovery-key':'davKeyProblem','dav-recovery-length':'davPasswordLength','dav-recovery-mismatch':'davPasswordMismatch','dav-recovery-legacy':'davLegacyPassword','dav-conditional':'davConditional','dav-invalid-address':'davInvalid','dav-auth':'davAuth',
  'dav-invalid-directory':'davDirectoryInvalid','dav-directory-not-found':'davDirectoryMissing',
  'dav-not-webdav':'davMethodUnsupported','dav-permission':'davPermission','dav-redirect':'davRedirect','dav-tls':'davTLS',
  'dav-journal-multiple':'davJournalMultiple','dav-journal-nonempty':'davJournalNonempty','dav-confirm-new-host':'davNewHostCancelled','dav-busy':'davChecking','dav-journal-no-library':'davJournalMissing','dav-journal-pending':'davJournalPending','dav-card-conflict':'davCardConflict',
  'dav-publish-unconfirmed':'davJournalPending','dav-original-unavailable':'davJournalOriginalMissing','dav-size':'davSize','dav-offline':'davOffline','dav-quota':'davQuota',
}
const Ring=()=>{
  const t=useTranslate()
  const {bytes,total,busy,phase}=useChatSync()
  const percent=bytes!==undefined&&total&&total>0?Math.min(100,Math.round(bytes*100/total)):undefined
  return <span className={styles.status} role="status">
    {busy?<svg viewBox="0 0 20 20" className={styles.ring} aria-hidden="true">
      <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" opacity=".18" strokeWidth="2"/>
      <circle className={percent===undefined?styles.spin:undefined} cx="10" cy="10" r="8" fill="none" stroke="currentColor"
        strokeWidth="2" pathLength="100" strokeDasharray={(percent??26)+' 100'} strokeLinecap="round"/>
    </svg>:<span className={styles.dot} data-phase={phase} aria-hidden="true"/>}
    <span>{t(phases[phase])}{busy&&percent!==undefined?' '+percent+'%':''}</span>
  </span>
}
const signals={offline:'davLampOffline',syncing:'davLampSyncing',partial:'davPartial',online:'davLampOnline'} as const
export const SidebarChatSync=()=>{
  const t=useTranslate()
  const visible=useChatSync(s=>s.enabled&&s.show)
  const signal=useChatSync(s=>s.phase==='upload'||s.phase==='download'||s.phase==='committing'
    ? 'syncing' : s.phase==='partial' ? 'partial' : s.connected ? 'online' : 'offline')
  return hasChatSync&&visible?<button className={styles.sidebar} data-dav-sidebar data-sync-status={signal}
    type="button" aria-label={t('davTitle')+' · '+t(signals[signal])} onClick={()=>openSettings('data')}>
    <span className={styles.signal} role="status">
      <span className={styles.light} aria-hidden="true"/>{t(signals[signal])}
    </span>
  </button>:null
}

// Keep only non-secret form fields as a local draft. A failed test must not
// install a sync endpoint or place any credentials in WebView storage.
type ConnectionDraft={base:string;directory:string;user:string}
const draftKey='deck-chat-dav-draft-v1'
const emptyDraft:ConnectionDraft={base:'',directory:'',user:''}
function readDraft():ConnectionDraft|undefined{
  try{
    const x=JSON.parse(localStorage.getItem(draftKey)??'null')
    if(x&&typeof x.base==='string'&&typeof x.directory==='string'&&typeof x.user==='string')
      return {base:x.base,directory:x.directory,user:x.user}
  }catch{}
  return undefined
}
function persistDraft(x?:ConnectionDraft){
  try{
    if(!x){localStorage.removeItem(draftKey);return}
    let safeBase=''
    try{
      const url=new URL(x.base.trim())
      if((url.protocol==='https:'||url.protocol==='http:')&&!url.username&&!url.password&&!url.search&&!url.hash) safeBase=x.base
    }catch{}
    localStorage.setItem(draftKey,JSON.stringify({...x,base:safeBase}))
  }catch{}
}

export const ChatSyncSettings=()=>{
  const t=useTranslate()
  const s=useChatSync()
  const [on,setOn]=useState(s.enabled)
  const [draft,setDraft]=useState<ConnectionDraft|undefined>(()=>s.enabled?undefined:readDraft())
  const {base,directory,user}=draft??emptyDraft
  const [connection,setConnection]=useState<SyncConnection>({})
  const [ready,setReady]=useState(false)
  const [password,setPassword]=useState('')
  const [recovery,setRecovery]=useState('')
  const [working,setWorking]=useState(false)
  const savingField=useRef(false)
  const [pendingHost,setPendingHost]=useState<{base:string;host:string}>()
  const [issue,setIssue]=useState('')
  const [preview,setPreview]=useState<Awaited<ReturnType<typeof validateSyncConnection>>>()
  const revealPassword=useCallback(()=>connection.scope?revealSyncSecret(connection.scope,'password'):Promise.resolve(''),[connection.scope])
  const revealRecovery=useCallback(()=>connection.scope?revealSyncSecret(connection.scope,'recovery'):Promise.resolve(''),[connection.scope])
  const savedEndpoint=connection.journal&&Boolean(connection.scope)
  const configured=savedEndpoint&&s.enabled&&s.scope===connection.scope
  useEffect(()=>{
    if(!hasChatSync)return
    let live=true
    void syncConnection().then(c=>{
      if(!live)return
      setConnection(c)
      setDraft(d=>d??{base:c.base??'',directory:c.directory??'',user:c.user??''})
    }).catch(()=>{}).finally(()=>{if(live)setReady(true)})
    return ()=>{live=false}
  },[])
  const invalidate=()=>{setPreview(undefined);setIssue('');setPendingHost(undefined)}
  const toggle=(selected:boolean)=>{
    invalidate();setOn(selected);setPassword('');setRecovery('')
    if(!selected) {saveSyncPrefs({enabled:false});return}
    if(savedEndpoint&&connection.scope&&s.scope===connection.scope){
      setDraft({base:connection.base??'',directory:connection.directory??'',user:connection.user??''})
      saveSyncPrefs({scope:connection.scope,journal:true,enabled:true})
    }
  }
  const edit=(part:Partial<ConnectionDraft>)=>{
    invalidate()
    const next={base,directory,user,...part}
    persistDraft(next)
    setDraft(next)
  }
  const saveField=async(field:'base'|'directory',value:string,approvedBase?:string)=>{
    if(!configured||savingField.current)return
    const next={base:connection.base??'',directory:connection.directory??'',user:connection.user??'', [field]:value.trim()}
    if(next[field]===(connection[field]??''))return
    invalidate();savingField.current=true;setWorking(true)
    try{
      const origin=(raw:string)=>{const u=new URL(raw); if(u.protocol==='http:'){u.protocol='https:';if(u.port==='80')u.port=''}return u.origin}
      let reuse=false
      if(field==='base'&&connection.hasPassword&&origin(next.base)!==origin(connection.base??'')){
        if(approvedBase!==next.base) {setPendingHost({base:next.base,host:new URL(next.base).host});return}
        reuse=true
      }
      await changeSyncEndpoint(next,reuse)
      setDraft(next)
      persistDraft()
      try{setConnection(await syncConnection())}
      catch{setConnection({...connection,...next,scope:useChatSync.getState().scope})}
    }catch(e){
      setIssue(e instanceof TypeError?'dav-invalid-address':e instanceof Error?e.message:'dav-unavailable')
      setDraft({...next,[field]:connection[field]??''})
      persistDraft()
    }finally{savingField.current=false;setWorking(false)}
  }
  const fieldChange=(field:'base'|'directory',value:string)=>{
    if(configured) {invalidate();setDraft({...draft??emptyDraft,[field]:value})}
    else edit({[field]:value})
  }
  const connect=async()=>{
    invalidate();setWorking(true)
    try{
      const response=await validateSyncConnection({base,directory,user,password,recovery})
      persistDraft()
      setConnection(await syncConnection())
      setPreview(response);setPassword('');setRecovery('')
    }catch(e){setIssue(e instanceof Error?e.message:'dav-unavailable')}
    finally{setWorking(false)}
  }
  if(!hasChatSync)return null
  return <SettingsDisclosure heading={t('davAdvanced')} data-dav-advanced>
    <section className={styles.content} aria-label={t('davTitle')}>
      <label className={styles.line}><strong>{t('davTitle')}</strong>
        <SettingsSwitch aria-label={t('davTitle')} checked={on} disabled={!ready||working}
          onChange={e=>toggle(e.target.checked)}/>
      </label>
      {on&&<>
        <fieldset disabled={working||s.busy&&!configured} className={styles.fields}>
          <label>{t('davAddress')}<input type="url" placeholder="https://nas.example.com/dav/" value={base} maxLength={2048}
            autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={e=>fieldChange('base',e.target.value)}
            onBlur={e=>void saveField('base',e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.blur()}}}/></label>
          {pendingHost&&<div className={styles.preview} role="status">
            <p>{t('davNewHostConfirm',{host:pendingHost.host})}</p>
            <div className={styles.line}>
              <button type="button" onClick={()=>void saveField('base',pendingHost.base,pendingHost.base)}>{t('confirm')}</button>
              <button type="button" onClick={()=>{invalidate();setDraft({...draft??emptyDraft,base:connection.base??''})}}>{t('cancel')}</button>
            </div>
          </div>}
          <label>{t('davDirectory')}<input value={directory} maxLength={1024} autoCapitalize="none" autoCorrect="off"
            spellCheck={false} placeholder={t('davDirectoryExample')}
            onChange={e=>fieldChange('directory',e.target.value)}
            onBlur={e=>void saveField('directory',e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.blur()}}}/></label>
          <SettingsDisclosure heading={t('davFieldHelp')}>
            {configured&&<p>{t('davAutoSaveHelp')}</p>}
            <p>{t('davDirectoryHint')}</p><p>{t('davAddressHint')}</p>
          </SettingsDisclosure>
          <label>{t('davUsername')}<input value={user} maxLength={256} autoComplete="username"
            readOnly={configured} onChange={e=>edit({user:e.target.value})}/></label>
          <label>{t('davPassword')}<SettingsSecret aria-label={t('davPassword')} value={password} maxLength={4096} autoComplete="off"
            readOnly={configured} saved={configured&&connection.hasPassword} loadSecret={revealPassword}
            onChange={e=>{invalidate();setPassword(e.target.value)}}/></label>
          <label>{t('davExistingKey')}<SettingsSecret aria-label={t('davExistingKey')} value={recovery} maxLength={256} autoComplete="off"
            readOnly={configured} saved={configured&&connection.hasRecovery} loadSecret={revealRecovery}
            placeholder={configured&&!connection.hasRecovery?t('davRecoveryNotStored'):undefined}
            onChange={e=>{invalidate();setRecovery(e.target.value)}}/></label>
          {!configured&&!preview&&<p className={styles.note}>{t('davPasswordLength')}</p>}
          {!configured&&<button type="button" disabled={!base.trim()||Boolean(preview)} onClick={()=>void connect()}>
            {t(working?'davChecking':'davConnectUnified')}</button>}
          {configured&&<button type="button" disabled={s.busy} onClick={()=>{invalidate();saveSyncPrefs({enabled:false})}}>
            {t('davEditConnection')}</button>}
        </fieldset>
        {preview&&!s.enabled&&<div className={styles.preview} role="status">
          <p>{t('davMergePreview',{local:preview.localCount,remote:preview.remoteCount})}</p>
          {preview.partial&&<p>{t('davJournalPending')}</p>}
          {!preview.remote&&<p>{t('davKeyWarning')}</p>}
          <button type="button" onClick={()=>{
            saveSyncPrefs({scope:preview.scope,journal:true,enabled:true});setPreview(undefined)
          }}>{t('davEnable')}</button>
        </div>}
        {s.enabled&&<>
          <div className={styles.line}><Ring/><button type="button" disabled={s.busy} onClick={requestChatSync}>{t('davNow')}</button></div>
          {s.last&&<p>{t('davLast',{time:new Date(s.last).toLocaleString()})}</p>}
        </>}
        <label className={styles.line}>{t('davInterval')}
          <SettingsSelect aria-label={t('davInterval')} value={s.interval} onValueChange={picked=>saveSyncPrefs({interval:Number(picked) as Interval})}>
            {intervalSeconds.map(n=><option key={n} value={n}>{n<60?t('davSeconds',{n}):t('davMinutes',{n:n/60})}</option>)}
          </SettingsSelect>
        </label>
        <label className={styles.line}>{t('davSidebar')}<SettingsSwitch checked={s.show}
          onChange={e=>saveSyncPrefs({show:e.target.checked})}/></label>
        {(issue||s.error)&&<p role="alert" className={styles.error}>{t(issue==='dav-offline'?'davTestOffline':problems[issue||s.error||'']??'davUnavailable')}</p>}
      </>}
    </section>
  </SettingsDisclosure>
}
