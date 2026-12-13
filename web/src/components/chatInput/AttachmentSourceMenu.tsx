import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconButton } from '../base/IconButton.js'
import { Plus } from './ComposerChoice.js'
import { useTranslate } from '../../i18n/index.js'
import type { AttachmentSource } from '../../services/api/pickAttachment.js'
import styles from './AttachmentSourceMenu.module.css'

const entries = [
  ['camera','attachmentCamera','M3 6h3l1-2h6l1 2h3v8H3z M12 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'],
  ['photos','attachmentPhotos','M3 3h14v14H3z M3 14l5-5 3 3 2-2 4 4 M13.5 6.5h.01'],
  ['files','attachmentFiles','M3 6h5l2 2h7v8H3z M3 6V4h6l2 2h5v2'],
] as const

export const AttachmentSourceMenu = ({disabled,busy,choose}:{
  disabled:boolean;busy:boolean;choose:(source:AttachmentSource)=>void;
}) => {
  const t=useTranslate()
  const id=useId()
  const [open,setOpen]=useState(false)
  const {anchorRef,floatingRef,position}=useAnchoredPosition<HTMLSpanElement,HTMLDivElement>(open,
    {side:'top',align:'start',clampToViewport:true,offset:8,maxHeight:220,minSpace:132})
  const items=useRef<(HTMLButtonElement|null)[]>([])
  useEffect(()=>{
    const dismiss=()=>setOpen(false)
    document.addEventListener('seekdeck:leave-chat',dismiss)
    return ()=>document.removeEventListener('seekdeck:leave-chat',dismiss)
  },[])
  useDismiss(open,[anchorRef,floatingRef],()=>setOpen(false))
  useEffect(()=>{
    if(!open)return
    items.current[0]?.focus({preventScroll:true})
    const back=(event:Event)=>{
      event.preventDefault()
      setOpen(false)
      anchorRef.current?.querySelector('button')?.focus({preventScroll:true})
    }
    document.addEventListener('seekdeck:android-back',back)
    return ()=>document.removeEventListener('seekdeck:android-back',back)
  },[open])
  useEffect(()=>{if(disabled||busy)setOpen(false)},[disabled,busy])
  const keys=(event:KeyboardEvent,index:number)=>{
    let next=-1
    if(event.key==='ArrowDown')next=(index+1)%entries.length
    if(event.key==='ArrowUp')next=(index+entries.length-1)%entries.length
    if(event.key==='Home')next=0
    if(event.key==='End')next=entries.length-1
    if(next>=0){event.preventDefault();items.current[next]?.focus({preventScroll:true})}
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setOpen(false);anchorRef.current?.querySelector('button')?.focus()}
    if(event.key==='Tab')setOpen(false)
  }
  return <>
    <span ref={anchorRef} className={styles.anchor}>
      <IconButton size="m" tone="primary" icon={<Plus />} tooltip={t('uploadFile')}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open?id:undefined} aria-busy={busy}
        disabled={disabled||busy} onClick={()=>setOpen(value=>!value)} />
    </span>
    {open&&createPortal(<div id={id} ref={floatingRef} className={styles.menu+' glass-surface glass-files'} style={position ?? undefined}
      role="menu" aria-label={t('uploadFile')}>
      {entries.map(([source,label,shape],i)=><button key={source} type="button" role="menuitem"
        ref={el=>{items.current[i]=el}} onKeyDown={event=>keys(event,i)}
        onClick={()=>{setOpen(false);choose(source)}}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none"
          stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round"><path d={shape}/></svg>
        {t(label)}
      </button>)}
    </div>,document.body)}
  </>
}
