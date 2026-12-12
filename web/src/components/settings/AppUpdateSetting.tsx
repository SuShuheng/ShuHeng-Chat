import { SettingsDisclosure } from './SettingsDisclosure.js'
import { useEffect, useRef, useState } from 'react'
import { isAndroid, downloadNativeUpdate, sendNativeMessage, type UpdateProgress } from '../../services/api/nativeBridge.js'
import { observeUpdateReceipt, useAppUpdateWatch } from '../../services/appUpdateWatch.js'
import { useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import styles from './Settings.module.css'

const formatVersion = (version?: string, build?: string) => version ? build ? version + ' (Build ' + build + ')' : version : ''

type Result = {
  state: 'unavailable' | 'busy' | 'available' | 'latest' | 'incompatible' | 'error'
  current?: string
  currentBuild?: string
  version?: string
  build?: string
  minOS?: string
  notes?: string
}

const translations = {
  'zh-CN': {
    title: '应用更新', check: '检查更新', checking: '正在检查…', latest: '已是最新版本',
    current: '当前', found: '发现新版本', download: '下载更新', connecting: '正在连接…', downloading: '正在下载', verifying: '正在校验安装包…',
    incompatible: '新版要求 iOS / iPadOS', unavailable: '无法识别当前应用版本',
    busy: '正在处理另一次更新，请稍后再试', error: '暂时无法读取 SH Market，请重试。',
    integrity: '校验未通过，未打开安装包。', failed: '未能下载或分享安装包，请重试。',
    active: '请等当前对话或生图结束后再更新。',
    help: '下载后从分享菜单选 LiveContainer，再选「替换」。如果菜单中没有 LiveContainer，先存到「文件」，再从 LiveContainer 的「+」导入。不要先删除旧应用。',
    pending: '等待 LiveContainer 替换安装，最多确认 5 分钟。',
    confirmed: '已确认更新，版本信息已刷新。', expired: '5 分钟内未确认安装，已停止检测。',
  },
  'zh-TW': {
    title: '應用程式更新', check: '檢查更新', checking: '正在檢查…', latest: '已是最新版本',
    current: '目前', found: '發現新版本', download: '下載更新', connecting: '正在連線…', downloading: '正在下載', verifying: '正在驗證安裝套件…',
    incompatible: '新版需要 iOS / iPadOS', unavailable: '無法辨識目前的應用程式版本',
    busy: '正在處理另一次更新，請稍後再試', error: '暫時無法讀取 SH Market，請重試。',
    integrity: '驗證未通過，未開啟安裝套件。', failed: '無法下載或分享安裝套件，請重試。',
    active: '請等目前的對話或圖片生成結束後再更新。',
    help: '下載後從分享選單選 LiveContainer，再選「取代」。若選單沒有 LiveContainer，先存到「檔案」，再從 LiveContainer 的「+」匯入。不要先刪除舊的應用程式。',
    pending: '等待 LiveContainer 取代安裝，最多確認 5 分鐘。',
    confirmed: '已確認更新，版本資訊已重新整理。', expired: '5 分鐘內未確認安裝，已停止檢查。',
  },
  'en-US': {
    title: 'App updates', check: 'Check for updates', checking: 'Checking…', latest: 'You’re up to date',
    current: 'Installed:', found: 'Update available:', download: 'Download update', connecting: 'Connecting…', downloading: 'Downloading', verifying: 'Verifying installer…',
    incompatible: 'The new version requires iOS / iPadOS', unavailable: 'Unable to identify this app version',
    busy: 'Another update operation is running. Try again shortly.', error: 'Couldn’t read SH Market. Try again.',
    integrity: 'Verification failed. The installer was not opened.', failed: 'Couldn’t download or share the IPA. Try again.',
    active: 'Wait for the current reply or image generation to finish before updating.',
    help: 'After download, share to LiveContainer and choose Replace. If LiveContainer isn’t listed, save to Files and import with the + button in LiveContainer. Don’t delete the old app first.',
    pending: 'Waiting for LiveContainer to replace the app (up to 5 minutes).',
    confirmed: 'Update confirmed. The installed version is now shown.', expired: 'Installation was not confirmed within 5 minutes. Checking stopped.',
  },
} as const

export function AppUpdateSetting({ direct = false }: { direct?: boolean } = {}) {
  const locale = useSettings(s => s.locale)
  const base = translations[locale]
  const android = locale==='en-US' ? {
    incompatible:'The new version requires Android',error:'Could not read the ShuHeng download catalog. Try again.',
    help:'After verification, confirm the update in Android. If prompted, allow installs from this app.',
    failed:'Could not download or open the APK.'
  } : locale==='zh-TW' ? {
    incompatible:'新版需要 Android',error:'暫時無法讀取書蘅網盤更新清單，請重試。',
    help:'校驗完成後請在 Android 確認更新。如果系統提示，請先允許從本應用程式安裝。',
    failed:'無法下載或開啟 APK。'
  } : {
    incompatible:'新版需要 Android',error:'暂时无法读取书蘅网盘更新清单，请重试。',
    help:'校验完成后请在 Android 确认更新。若系统提示，请先允许从本应用安装。',
    failed:'无法下载或打开 APK。'
  }
  const t = isAndroid ? {...base,...android} : base
  const local = useAppUpdateWatch()
  const mounted = useRef(false)
  const running = useRef(false)
  const [checking, setChecking] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [progress,setProgress]=useState<UpdateProgress>()
  const [stalled,setStalled]=useState(false)
  useEffect(()=>{
    if(!downloading||!progress||'verifying' in progress)return
    const timer=window.setTimeout(()=>setStalled(true),1800)
    return ()=>window.clearTimeout(timer)
  },[downloading,progress])
  const [result, setResult] = useState<Result>()
  const [downloadStatus, setDownloadStatus] = useState<'integrity' | 'active' | 'failed'>()

  async function check() {
    if (running.current) return
    running.current = true
    setChecking(true)
    setDownloadStatus(undefined)
    try {
      const next = await sendNativeMessage({ op: 'appUpdateCheck' }) as Result
      if (mounted.current) setResult(next?.state ? next : { state: 'error' })
    } catch {
      if (mounted.current) setResult({ state: 'error' })
    } finally {
      running.current = false
      if (mounted.current) setChecking(false)
    }
  }

  async function download() {
    if (running.current || result?.state !== 'available' || !result.version || !result.build) return
    running.current = true
    setDownloading(true)
    setProgress(undefined)
    setStalled(false)
    setDownloadStatus(undefined)
    try {
      const ok = await downloadNativeUpdate(result.version,result.build,sample=>{
        if (!mounted.current) return
        setStalled(false)
        setProgress(previous=>{
          if(previous && ('verifying' in previous || (!('verifying' in sample) && sample.bytes<previous.bytes)))return previous
          return sample
        })
      })
      if (!observeUpdateReceipt(ok) && mounted.current) setDownloadStatus('failed')
    } catch (error) {
      const detail = String(error)
      if (mounted.current) setDownloadStatus(detail.includes('update-integrity') ? 'integrity'
        : detail.includes('update-active-work') ? 'active' : 'failed')
    } finally {
      running.current = false
      if (mounted.current) setDownloading(false)
    }
  }

  useEffect(() => {
    mounted.current = true
    void check()
    return () => { mounted.current = false }
  }, [])

  const verifying = progress && 'verifying' in progress
  const sample = progress && !('verifying' in progress) ? progress : undefined
  const percent = verifying ? 100 : sample ? Math.floor(sample.bytes / sample.total * 100) : undefined
  const speed = stalled && sample ? 0 : sample?.bytesPerSecond
  const units = speed!==undefined && speed>=1048576 ? 'MiB/s' : speed!==undefined && speed>=1024 ? 'KiB/s' : 'B/s'
  const divisor = units==='MiB/s'?1048576:units==='KiB/s'?1024:1
  const speedText=speed===undefined?'—':new Intl.NumberFormat(locale,{maximumFractionDigits:units==='B/s'?0:1}).format(speed/divisor)+' '+units
  const installing = local.phase === 'pending'
  const installedVersion = local.current ?? result?.current
  const installedBuild = local.currentBuild ?? result?.currentBuild
  const alreadyInstalled = installedVersion === result?.version && installedBuild === result?.build
  const info = checking ? t.checking : result?.state === 'available'
    ? alreadyInstalled ? t.latest : t.found + ' ' + formatVersion(result.version, result.build)
    : result?.state === 'incompatible' ? t.incompatible + ' ' + result.minOS
    : result ? t[result.state] : ''

  return (
    <SettingsDisclosure heading={t.title} open={direct} detail={formatVersion(installedVersion, installedBuild) || undefined} data-testid="app-update">
      <div className={styles.row}>
        <div style={{ flex: 1, minWidth: 0 }}>
          {installedVersion && <div className={styles.description} data-testid="installed-app-version">
            {t.current} {formatVersion(installedVersion, installedBuild)}
          </div>}
        </div>
          {downloading ? <div className={styles.updateProgress} data-testid="update-download-progress">
            <div className={styles.updateRing} role="progressbar" aria-label={t.downloading} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" className={percent===undefined ? styles.updateRingSpin : undefined}>
                <circle className={styles.updateRingTrack} cx="20" cy="20" r="17" />
                <circle className={styles.updateRingValue} cx="20" cy="20" r="17" pathLength="100"
                  strokeDasharray={percent===undefined?'24 100':`${percent} 100`} transform="rotate(-90 20 20)" />
              </svg>
              {percent!==undefined && <span aria-hidden="true">{percent}%</span>}
            </div>
            {verifying ? <span role="status">{t.verifying}</span> :
              <div>
                <div className={styles.updateSpeed} data-testid="update-download-speed">{speedText}</div>
                <div className={styles.description}>{sample?t.downloading:t.connecting}</div>
              </div>}
          </div> :
        <Button size="m" variant="outlined" className={styles.cellButton}
          disabled={checking || installing} onClick={() => void check()}>{t.check}</Button>}
      </div>
      <div className={styles.description} aria-live="polite">{info}</div>
      {local.phase !== 'idle' && <div className={styles.description} aria-live="polite">{t[local.phase]}</div>}
      {result?.state === 'available' && !checking && !alreadyInstalled && (
        <>
          {result.notes && <p className={styles.description}>{result.notes}</p>}
          <p className={styles.description}>{t.help}</p>
          {!downloading && <Button size="m" variant="outlined" disabled={installing} onClick={() => void download()}>{t.download}</Button>}
          {downloadStatus && <div className={styles.description} aria-live="polite">{t[downloadStatus]}</div>}
        </>
      )}
    </SettingsDisclosure>
  )
}
