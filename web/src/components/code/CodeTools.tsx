import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {useTranslate,type TranslationKey} from '../../i18n/index.js'
import {isNative} from '../../services/api/nativeBridge.js'
import {quoteChatImage} from '../../services/chat/quoteImage.js'
import {useChatStore} from '../../services/chat/store.js'
import {copyText} from '../../utils/clipboard.js'
import {showToast} from '../base/toastState.js'
import {useAnchoredPosition,useDismiss} from '../base/anchored.js'
import {svgToGIF} from './svgGif.js'
import {exportCodePNG,exportGIF,shareCode} from './codeArtifactExport.js'
import {cleanSVG,svgImageURL,svgToPNG} from './svgArtifact.js'
import styles from './CodeArtifacts.module.css'

export function ShareIcon(){return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M12 14V3m-4 4 4-4 4 4M7 10H5v10h14V10h-2" /></svg>}

function GifProgress({value,cancel}:{value:number;cancel:()=>void}){
  const t=useTranslate()
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=dialog.current
    el?.showModal()
    return ()=>el?.close()
  },[])
  return createPortal(<dialog ref={dialog} aria-label={t('codeGIFCreating')} className={styles.gifProgress}
    onCancel={event=>{event.preventDefault();cancel()}}>
    <strong>{t('codeGIFCreating')} · {value}%</strong>
    <progress max={100} value={value} aria-label={t('codeGIFCreating')}/>
    <p>{t('codeGIFScope')}</p>
    <button type="button" className={styles.action} onClick={cancel}>{t('cancel')}</button>
  </dialog>,document.body)
}

export const CodeShare=({code,language,svg,disabled=false}:{
  code:string;language:string;svg?:string;disabled?:boolean
})=>{
  const t=useTranslate()
  const [open,setOpen]=useState(false)
  const close=()=>setOpen(false)
  const [progress,setProgress]=useState<number|null>(null)
  const job=useRef<AbortController|null>(null)
  useEffect(()=>{
    setProgress(null)
    return ()=>{job.current?.abort();job.current=null}
  },[code])
  // SVG source can also be shared from the side pane before inline preview.
  const animation=useMemo(()=>{
    if(!open||(!svg&&language.trim().toLowerCase()!=='svg'))return
    try{
      const safe=svg??cleanSVG(code)
      return /<animate(?:Motion|Transform)?\\s|animation-name:/.test(safe)?safe:undefined
    }catch{return}
  },[open,svg,code,language])
  const convert=async(source:string,save:boolean)=>{
    close()
    if(job.current)return
    const controller=new AbortController()
    job.current=controller
    setProgress(0)
    try{
      const gif=await svgToGIF(source,controller.signal,n=>{if(!controller.signal.aborted)setProgress(n)})
      if(controller.signal.aborted)return
      setProgress(null)
      if(await exportGIF(gif,save,controller.signal)&&save&&!controller.signal.aborted)showToast({key:'codeGIFSaved'})
    }catch(error){
      if(!controller.signal.aborted&&!(error instanceof DOMException&&error.name==='AbortError')){
        const why=String(error)
        showToast({key:why.includes('too-large')?'codeGIFLimit':why.includes('still')?'codeGIFStill':
          why.includes('image-photos-denied')?'codeGIFPermission':'codeGIFFailed',type:'error'})
      }
    }finally{
      if(job.current===controller){job.current=null;setProgress(null)}
    }
  }
  const {anchorRef,floatingRef,position}=useAnchoredPosition<HTMLSpanElement,HTMLDivElement>(open,{align:'end',offset:6})
  useDismiss(open,[anchorRef,floatingRef],close)
  useEffect(()=>{if(open) floatingRef.current?.querySelector<HTMLButtonElement>('button')?.focus()},[open,floatingRef])
  const run=async(key:TranslationKey,work:()=>Promise<boolean>,copied=false)=>{
    close()
    try{
      if(!await work())showToast({key,type:'error'})
      else if(copied)showToast({key:'copied'})
    }catch{showToast({key,type:'error'})}
  }
  const actions:{label:TranslationKey;activate:()=>void}[]=[
    {label:'codeCopySource',activate:()=>void run('copyFailed',()=>copyText(code),true)},
    {label:'codeShareFile',activate:()=>void run('codeShareFailed',()=>shareCode(code,language))},
  ]
  if(svg)actions.push(
    {label:'codeCopyImage',activate:()=>void run('copyFailed',async()=>exportCodePNG(await svgToPNG(svg),true),true)},
    {label:'codeShareSVG',activate:()=>void run('codeShareFailed',()=>shareCode(svg,'svg',true))},
    {label:'codeSharePNG',activate:()=>void run('codeShareFailed',async()=>exportCodePNG(await svgToPNG(svg),false))},
  )
  if(animation)actions.push(
    {label:'codeShareGIF',activate:()=>void convert(animation,false)},
    {label:'codeSaveGIF',activate:()=>void convert(animation,true)},
  )
  if(svg && isNative)actions.push({label:'codeQuoteImage',activate:()=>{
    const sessionId=useChatStore.getState().activeId
    close()
    if(!sessionId)return
    void quoteChatImage(sessionId,()=>svgToPNG(svg)).then(result=>{
      if('error' in result)showToast({...result.error,type:'error'})
      else if(result.added)showToast({key:'codeImageQuoted'})
    })
  }})
  return <span className={styles.shareAnchor} ref={anchorRef}>
    <button className={styles.action} type="button" aria-haspopup="menu" aria-expanded={open}
      disabled={disabled} onClick={()=>setOpen(!open)}>
      <ShareIcon/><span>{t('codeShare')}</span>
    </button>
    {progress!==null&&<GifProgress value={progress} cancel={()=>{job.current?.abort();setProgress(null)}}/>}
    {open&&createPortal(<div className={styles.menu} style={position??undefined} ref={floatingRef} role="menu" aria-label={t('codeShare')}
      onKeyDown={event=>{
        if (event.key==='Escape'){
          event.preventDefault();event.stopPropagation();close()
          anchorRef.current?.querySelector<HTMLButtonElement>('button')?.focus();return
        }
        if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return
        event.preventDefault()
        const items=Array.from(event.currentTarget.querySelectorAll('button'))
        const at=items.findIndex(item=>item===document.activeElement)
        const index=event.key==='Home'?0:event.key==='End'?items.length-1:
          (at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length
        items[index]?.focus()
      }}>
      {actions.map(item=><button type="button" key={item.label} role="menuitem" onClick={item.activate}>{t(item.label)}</button>)}
    </div>,document.body)}
  </span>
}

export const CodeDots=({label}:{label:string})=><div className={styles.dots} role="status">
  <span className={styles.dotField} aria-hidden="true"/>
  <span>{label}</span>
</div>

export const useRenderedSVG=(code:string,enabled:boolean)=>{
  const [state,setState]=useState<{code:string;svg?:string;failed?:true}>()
  useEffect(()=>{
    if(!enabled)return
    let ignore=false
    const frame=requestAnimationFrame(()=>{
      try {
        const svg=cleanSVG(code)
        const image=new Image()
        image.src=svgImageURL(svg)
        image.decode().then(()=>{
          if(!ignore)setState({code,svg})
        },()=>{if(!ignore)setState({code,failed:true})})
      }catch{if(!ignore)setState({code,failed:true})}
    })
    return ()=>{ignore=true;cancelAnimationFrame(frame)}
  },[code,enabled])
  return enabled&&state?.code===code ? state : undefined
}

export const SVGImage=({code}:{code:string})=>{
  const state=useRenderedSVG(code,true)
  const t=useTranslate()
  if(state?.failed)return <p role="status">{t('codePreviewFailed')}</p>
  if(!state?.svg)return <CodeDots label={t('codeRendering')}/>
  return <img className={styles.svgImage} alt={t('codeSVGImage')} src={svgImageURL(state.svg)} />
}

export const ArtifactButton=({children,onClick,pressed}:{children:ReactNode;onClick:()=>void;pressed?:boolean})=>
  <button type="button" className={styles.action} onClick={onClick} aria-pressed={pressed}>{children}</button>
