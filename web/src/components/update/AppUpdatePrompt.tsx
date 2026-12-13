import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isAndroid, isNative, type UpdateProgress } from '../../services/api/nativeBridge.js'
import {
  checkAppUpdate, isNewerThan, runAppUpdate, updateKey,
  useAppUpdateCatalog, useAppUpdateTransfer, type UpdateError, type UpdateOffer,
} from '../../services/appUpdateActions.js'
import { useAppUpdateWatch } from '../../services/appUpdateWatch.js'
import { useChatStore } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { useSettingsDialog } from '../settings/settingsDialogState.js'
import styles from './AppUpdatePrompt.module.css'

const FIRST_CHECK = 4000
const CHECK_INTERVAL = 5 * 60_000
const RESUME_MIN_INTERVAL = 60_000
const RATE_MIN_SPAN = 250
const RATE_MAX_AGE = 2500

type DownloadProgress = Exclude<UpdateProgress, {verifying:true}>
type Receipt = {progress:DownloadProgress; anchor:{bytes:number;at:number}; rate?:{bytesPerSecond:number;at:number}} | {progress:{verifying:true}}

const acceptSample=(previous:Receipt|undefined,progress:UpdateProgress,at:number):Receipt=>{
  if(previous && 'verifying' in previous.progress) { return previous }
  if('verifying' in progress) { return {progress} }
  const prior=previous && 'anchor' in previous ? previous : undefined
  if(prior && (progress.total!==prior.progress.total || progress.bytes<=prior.progress.bytes)) { return prior }
  const elapsed=prior ? at-prior.anchor.at : 0
  const measured=progress.bytesPerSecond && progress.bytesPerSecond>0 ? progress.bytesPerSecond :
    prior && elapsed>=RATE_MIN_SPAN && elapsed<=RATE_MAX_AGE
      ? (progress.bytes-prior.anchor.bytes)*1000/elapsed : undefined
  const replaceAnchor=!prior || measured!==undefined || elapsed>RATE_MAX_AGE
  return {
    progress,
    anchor:replaceAnchor ? {bytes:progress.bytes,at} : prior.anchor,
    rate:measured!==undefined ? {bytesPerSecond:measured,at} : prior?.rate,
  }
}

const formatRate=(locale:string,bytesPerSecond:number)=>{
  const divisor=bytesPerSecond>=1048576?1048576:bytesPerSecond>=1024?1024:1
  const unit=divisor===1048576?'MiB/s':divisor===1024?'KiB/s':'B/s'
  const formatter=new Intl.NumberFormat(locale,{maximumFractionDigits:divisor===1?0:1})
  return (bytesPerSecond<1 ? '<'+formatter.format(1) : formatter.format(bytesPerSecond/divisor))+' '+unit
}

const labels = {
  'zh-CN': {
    title:'有新版本可更新', changes:'更新内容', speed:'下载速度', later:'一会再说', update:'立马更新', retry:'重试',
    noNotes:'此版本没有提供更新说明。', downloading:'正在下载安装包…', verifying:'正在校验安装包…',
    android:'下载并校验后，请在 Android 的安装界面确认。若系统提示，请允许从本应用安装。',
    ios:'下载并校验后，在分享菜单中选择 LiveContainer，再选「替换」。也可先存到「文件」，再用安装工具导入 IPA。',
    integrity:'安装包校验未通过，未打开安装器。', active:'请等当前对话或其他更新完成后再试。', failed:'未能下载或打开安装包。可重试，或稍后在「关于应用」检查更新。',
  },
  'zh-TW': {
    title:'有新版本可更新', changes:'更新內容', speed:'下載速度', later:'稍後再說', update:'立即更新', retry:'重試',
    noNotes:'此版本沒有提供更新說明。', downloading:'正在下載安裝套件…', verifying:'正在驗證安裝套件…',
    android:'下載並驗證後，請在 Android 的安裝畫面確認。若系統提示，請允許從本應用程式安裝。',
    ios:'下載並驗證後，在分享選單中選擇 LiveContainer，再選「取代」。也可先存到「檔案」，再用安裝工具匯入 IPA。',
    integrity:'安裝套件驗證未通過，未開啟安裝程式。', active:'請等目前的對話或其他更新完成後再試。', failed:'無法下載或開啟安裝套件。可重試，或稍後在「關於應用」檢查更新。',
  },
  'en-US': {
    title:'An update is available', changes:'What’s new', speed:'Download speed', later:'Maybe later', update:'Update now', retry:'Try again',
    noNotes:'No release notes were provided.', downloading:'Downloading update…', verifying:'Verifying installer…',
    android:'After verification, confirm the update in Android. If prompted, allow installs from this app.',
    ios:'After verification, share to LiveContainer and choose Replace. You can also save to Files and import the IPA in your installer.',
    integrity:'Verification failed. The installer was not opened.', active:'Wait for the current reply or update to finish, then try again.',
    failed:'Could not download or open the installer. Try again, or check in About App later.',
  },
} as const

const blockedByUI = (self?:HTMLElement) => {
  if (document.hidden) return true
  const overlays=document.querySelectorAll('dialog[open],[role="dialog"][aria-modal="true"],[role="menu"],[role="listbox"]')
  if (Array.from(overlays).some(el=>el!==self && !self?.contains(el))) return true
  const focused=document.activeElement
  return Boolean(focused && !self?.contains(focused) &&
    focused.closest('textarea,input,select,[contenteditable]:not([contenteditable=false])'))
}
const stateBlocks = () => {
  const chat=useChatStore.getState()
  return !chat.ready || chat.importingHistory || Object.keys(chat.streaming).length>0 ||
    useSettingsDialog.getState().open || useAppUpdateWatch.getState().phase==='pending'
}

export function AppUpdatePrompt({ready}:{ready:boolean}) {
  const offer=useAppUpdateCatalog(s=>s.offer)
  const [visible,setVisible]=useState<UpdateOffer>()
  const dismissed=useRef(new Set<string>())
  const local=useAppUpdateWatch()
  const busy=useAppUpdateTransfer(s=>s.busy)
  const handedOff=useAppUpdateTransfer(s=>s.handedOff)
  const settingsOpen=useSettingsDialog(s=>s.open)
  const chatBusy=useChatStore(s=>s.importingHistory || Object.keys(s.streaming).length>0)
  const eligible=(candidate:UpdateOffer) =>
    !dismissed.current.has(updateKey(candidate)) && handedOff!==updateKey(candidate) &&
    (!local.current || !local.currentBuild || isNewerThan(candidate,local.current,local.currentBuild))

  useEffect(() => {
    if (!isNative || !ready) return
    let disposed=false
    let running=false
    let lastStarted=0
    let timer:number|undefined
    const clear=()=>{if(timer!==undefined)window.clearTimeout(timer);timer=undefined}
    const arm=(delay:number)=>{clear();if(!disposed&&!document.hidden)timer=window.setTimeout(()=>void tick(),delay)}
    async function tick() {
      if (disposed || running || document.hidden) return
      if (useAppUpdateTransfer.getState().busy || useSettingsDialog.getState().open) {arm(RESUME_MIN_INTERVAL);return}
      running=true
      lastStarted=Date.now()
      await checkAppUpdate()
      running=false
      arm(CHECK_INTERVAL)
    }
    const resume=()=>{
      if(document.hidden){clear();return}
      if(!running)arm(lastStarted ? Math.max(0,RESUME_MIN_INTERVAL-(Date.now()-lastStarted)) : FIRST_CHECK)
    }
    arm(FIRST_CHECK)
    document.addEventListener('visibilitychange',resume)
    return ()=>{disposed=true;clear();document.removeEventListener('visibilitychange',resume)}
  },[ready])

  useEffect(()=>{
    if(!ready||!offer||visible||busy||settingsOpen||chatBusy||local.phase==='pending'||!eligible(offer))return
    function show() {
      if(!offer || blockedByUI() || stateBlocks() ||
        useAppUpdateTransfer.getState().busy || useAppUpdateCatalog.getState().offer!==offer)return
      setVisible(offer)
    }
    // Retry the display, not the network request, when a keyboard or another dialog is in use.
    show()
    const id=window.setInterval(show,400)
    return ()=>window.clearInterval(id)
  },[ready,offer,visible,busy,settingsOpen,chatBusy,local.phase,local.current,local.currentBuild,handedOff])

  useLayoutEffect(()=>{
    if(visible && !busy && (!ready || settingsOpen || chatBusy || local.phase==='pending' ||
      !eligible(visible) || !offer || updateKey(offer)!==updateKey(visible))) setVisible(undefined)
  },[ready,visible,busy,offer,handedOff,settingsOpen,chatBusy,local.phase,local.current,local.currentBuild])

  const close=useCallback((target:UpdateOffer)=>{
    dismissed.current.add(updateKey(target))
    setVisible(undefined)
  },[])
  const withdraw=useCallback(()=>setVisible(undefined),[])
  if(!visible) return null
  return <UpdateDialog target={visible} onDismiss={close} onWithdraw={withdraw} />
}

function UpdateDialog({target,onDismiss,onWithdraw}:{
  target:UpdateOffer;onDismiss:(target:UpdateOffer)=>void;onWithdraw:()=>void
}) {
  const locale=useSettings(s=>s.locale)
  const t=labels[locale]
  const labelId=useId()
  const notesId=useId()
  const guideId=useId()
  const dialog=useRef<HTMLDialogElement>(null)
  const running=useRef(false)
  const mounted=useRef(false)
  const [working,setWorking]=useState(false)
  const [receipt,setReceipt]=useState<Receipt>()
  const [expiredRateAt,setExpiredRateAt]=useState<number>()
  const rate=receipt && 'rate' in receipt ? receipt.rate : undefined
  useEffect(()=>{
    if(!working || !rate) { return }
    const timer=window.setTimeout(()=>setExpiredRateAt(rate.at),Math.max(0,RATE_MAX_AGE-(performance.now()-rate.at)))
    return ()=>window.clearTimeout(timer)
  },[working,rate])
  const [error,setError]=useState<UpdateError>()
  const close=()=>{if(!running.current)onDismiss(target)}

  useLayoutEffect(()=>{
    const node=dialog.current
    if(!node)return
    if(blockedByUI(node) || stateBlocks() || useAppUpdateTransfer.getState().busy) {
      onWithdraw()
      return
    }
    node.showModal()
    node.querySelector<HTMLButtonElement>('[data-update-dismiss]')?.focus({preventScroll:true})
    mounted.current=true
    const checkBlockers=()=>{
      if(!running.current && (blockedByUI(node) || stateBlocks())) {
        node.close()
        onWithdraw()
      }
    }
    const overlays=new MutationObserver(checkBlockers)
    overlays.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','role','aria-modal']})
    document.addEventListener('focusin',checkBlockers)
    document.addEventListener('visibilitychange',checkBlockers)
    return ()=>{
      mounted.current=false
      overlays.disconnect()
      document.removeEventListener('focusin',checkBlockers)
      document.removeEventListener('visibilitychange',checkBlockers)
      if(node.open)node.close()
    }
  },[onWithdraw])
  const start=async()=>{
    if(running.current)return
    running.current=true
    setWorking(true)
    setError(undefined)
    setReceipt(undefined)
    setExpiredRateAt(undefined)
    const outcome=await runAppUpdate(target,next=>{
      if(!mounted.current)return
      const at=performance.now()
      setReceipt(previous=>acceptSample(previous,next,at))
    })
    running.current=false
    if(!mounted.current)return
    setWorking(false)
    if(outcome)setError(outcome)
    else onDismiss(target)
  }
  const sample=receipt?.progress
  const verifying=Boolean(sample&&'verifying' in sample)
  const value=sample ? 'verifying' in sample ? 100 : Math.floor(sample.bytes/sample.total*100) : undefined
  const transferLabel=verifying?t.verifying:t.downloading
  const speedText=rate && rate.at!==expiredRateAt ? formatRate(locale,rate.bytesPerSecond) : undefined
  return createPortal(<dialog ref={dialog} className={`glass-surface ${styles.dialog}`}
    aria-labelledby={labelId} aria-describedby={guideId} aria-modal="true"
    data-testid="app-update-prompt" onCancel={event=>{event.preventDefault();close()}}>
    <header className={styles.header}>
      <div className={styles.badge} aria-hidden="true">
        <svg viewBox="0 0 32 32" width="30" height="30" fill="none" stroke="currentColor"
          strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" focusable="false">
          <path d="M7 17.5a9 9 0 1 1 4.1 7.6M6.9 22.5v-5h5" />
          <path d="M16 11.5v8m-3.1-3.1 3.1 3.1 3.1-3.1" />
          <path d="M24 5v5m-2.5-2.5h5" />
        </svg>
      </div>
      <div className={styles.heading}>
        <h2 id={labelId} className={styles.title}>{t.title}</h2>
        <p className={styles.version} dir="ltr">v{target.version} · Build {target.build}</p>
      </div>
    </header>
    <div className={styles.content} tabIndex={0} role="region" aria-labelledby={notesId}>
      <h3 id={notesId} className={styles.notesTitle}>{t.changes}</h3>
      <div className={styles.notes} data-testid="update-release-notes">{target.notes || t.noNotes}</div>
      <p id={guideId} className={styles.guide}>{isAndroid?t.android:t.ios}</p>
    </div>
    <div className={styles.actionArea}>
      {working&&<div className={styles.transfer}>
        <div className={styles.transferLabel}>
          <span role="status">{transferLabel}</span>
          <span className={styles.transferMetrics}>
            {speedText&&<span className={styles.speed} data-testid="update-prompt-download-speed">
              <span className={styles.srOnly}>{t.speed}: </span><span>{speedText}</span>
            </span>}
            {value!==undefined&&<span aria-hidden="true">{value}%</span>}
          </span>
        </div>
        <progress className={styles.progress} aria-label={transferLabel} max={100} value={value} />
      </div>}
      {error&&<p role="alert" className={styles.error}>{t[error]}</p>}
      <div className={styles.footer}>
        <Button size="m" variant="outlined" className={styles.later} data-update-dismiss disabled={working} onClick={close}>{t.later}</Button>
        <Button size="m" className={styles.update} disabled={working} onClick={()=>void start()}>{error?t.retry:t.update}</Button>
      </div>
    </div>
  </dialog>,document.body)
}
