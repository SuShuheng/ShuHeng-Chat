import { IconMenuOutline20, IconNewChatOutline20 } from '../base/icons.js'
import {useEffect,useRef,useState,type ReactNode} from 'react'
import { useSettings } from '../../services/settings.js'
import { useTranslate } from '../../i18n/index.js'
import { newChat } from '../../services/chat/store.js'
import { IconButton } from '../base/IconButton.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import { HeaderMarquee } from './HeaderMarquee.js'
import styles from './MobileHeader.module.css'

/** 移动端顶栏：左侧菜单打开侧边栏；会话页再显示标题与开启新对话 */
export const MobileHeader = ({ title, details, branch, todo }: { title?: string; details?: ReactNode; branch?: ReactNode; todo?: ReactNode }) => {
  const t = useTranslate()
  const locale=useSettings(s=>s.locale)
  const [actionsOpen,setActionsOpen]=useState(false)
  const actions=useRef<HTMLDivElement>(null)
  const more=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(!actionsOpen){return}
    const close=()=>setActionsOpen(false)
    const outside=(e:Event)=>{
      if(e.target instanceof Node&&!actions.current?.contains(e.target)&&
          !(e.target instanceof Element&&e.target.closest('[role=menu],dialog,[aria-modal=true]'))){close()}
    }
    const back=(e:Event)=>{
      if(e.defaultPrevented||!more.current?.getClientRects().length||(e instanceof KeyboardEvent&&e.key!=='Escape')||
          document.querySelector('dialog[open],[aria-modal=true],[role=menu]')){return}
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
      more.current?.focus({preventScroll:true})
    }
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    document.addEventListener('keydown',back,true)
    document.addEventListener('seekdeck:android-back',back,true)
    document.addEventListener('seekdeck:leave-chat',close)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      document.removeEventListener('keydown',back,true)
      document.removeEventListener('seekdeck:android-back',back,true)
      document.removeEventListener('seekdeck:leave-chat',close)
    }
  },[actionsOpen])
  const moreLabel=locale==='en-US'?'Chat actions':locale==='zh-TW'?'對話操作':'对话操作'
  return (
    <div className={styles.header} data-chat-header="mobile">
      <div className={styles.lead} data-chat-lead>
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconMenuOutline20 />}
          aria-label={t('expandSiderbarButton')}
          onClick={openMobileSider}
        />
        {title!==undefined&&<div className={styles.title} data-chat-title><HeaderMarquee text={title}/></div>}
      </div>
      {title === undefined ? null : (
        <>
          {todo}
          <div ref={actions} className={styles.actions} data-chat-action-group data-open={actionsOpen||undefined}>
            <button ref={more} type="button" aria-label={moreLabel} aria-expanded={actionsOpen} data-chat-action-overflow
              className={styles.more} onClick={()=>setActionsOpen(value=>!value)}>
              <svg width="23" height="23" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
            </button>
            <div className={styles.actionItems} data-chat-action-items>
            {details}
            {branch}
            <IconButton
              size="xl"
              tone="primary"
              icon={<IconNewChatOutline20 />}
              aria-label={t('newChat')}
              onClick={newChat}
            />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
