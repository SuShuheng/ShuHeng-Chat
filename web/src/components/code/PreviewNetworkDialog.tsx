import {useId,useLayoutEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import {useSettings} from '../../services/settings.js'
import {Button} from '../base/Button.js'
import styles from './CodeArtifacts.module.css'

const copy={
  'zh-CN':{mirror:'原 CDN 无法加载时，仅对已校验的同版本脚本使用备用镜像。',loadError:'CDN 和备用镜像未能提供通过校验的脚本。',retry:'重试预览',title:'允许预览联网？',reason:'此 HTML 引用了以下公共资源域名。联网后，这些网站会收到来自此页面的请求。',remember:'仅对此 HTML 生效，下次打开无需再次确认。',allow:'允许并记住',offline:'离线预览',managed:'允许预览联网',revoke:'撤销联网权限',error:'无法保存授权，已保持离线。',revokeError:'无法删除已记住的授权，当前预览已离线。'},
  'zh-TW':{mirror:'原 CDN 無法載入時，僅對已驗證的同版本指令碼使用備用鏡像。',loadError:'CDN 和備用鏡像未能提供通過驗證的指令碼。',retry:'重試預覽',title:'允許預覽連線？',reason:'此 HTML 引用了以下公共資源網域。連線後，這些網站會收到來自此頁面的請求。',remember:'僅對此 HTML 生效，下次開啟無需再次確認。',allow:'允許並記住',offline:'離線預覽',managed:'允許預覽連線',revoke:'撤銷連線權限',error:'無法儲存授權，已保持離線。',revokeError:'無法刪除已記住的授權，目前預覽已離線。'},
  'en-US':{mirror:'If the original CDN fails, a fallback mirror is used only for verified, version-pinned scripts.',loadError:'Neither the CDN nor its fallback provided a verified script.',retry:'Retry preview',title:'Let this preview go online?',reason:'This HTML references the public resource hosts below. These sites will receive requests from this page.',remember:'Only this HTML is authorized. You won’t be asked again the next time it opens.',allow:'Allow and remember',offline:'Preview offline',managed:'Allow network access',revoke:'Revoke network access',error:'Permission could not be saved. The preview stayed offline.',revokeError:'The saved permission could not be removed. This preview is offline now.'},
} as const
export const usePreviewNetworkCopy=()=>copy[useSettings(s=>s.locale)]

export function PreviewNetworkDialog({hosts,mirror,onAllow,onDecline}:{
  hosts:readonly string[];mirror?:boolean;onAllow:()=>void;onDecline:()=>void
}){
  const text=usePreviewNetworkCopy()
  const ref=useRef<HTMLDialogElement>(null)
  const title=useId(),description=useId()
  useLayoutEffect(()=>{
    const element=ref.current
    element?.showModal()
    return ()=>element?.close()
  },[])
  return createPortal(
    <dialog ref={ref} className={styles.networkDialog} aria-labelledby={title} aria-describedby={description}
      onCancel={event=>{event.preventDefault();onDecline()}} data-testid="preview-network-consent">
      <div className={styles.networkIcon} aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round">
          <circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.2" ry="9"/><path d="M3 12h18"/>
        </svg>
      </div>
      <h2 id={title}>{text.title}</h2>
      <p id={description}>{text.reason}</p>
      <ul>{hosts.map(host=><li key={host}>{host}</li>)}</ul>
      {mirror&&<p>{text.mirror}</p>}
      <p>{text.remember}</p>
      <div className={styles.networkActions}>
        <Button variant="outlined" size="m" onClick={onDecline} autoFocus>{text.offline}</Button>
        <Button variant="primary" size="m" onClick={onAllow}>{text.allow}</Button>
      </div>
    </dialog>,document.body)
}
