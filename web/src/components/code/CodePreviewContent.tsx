import {useEffect,useMemo,useReducer,useRef,useState} from 'react'
import Prism from 'prismjs'
import {getHighlightLang,isHighlightLoaded,loadHighlight} from '../../services/markdown/highlight.js'
import {useTranslate} from '../../i18n/index.js'
import {isNative,sendNativeMessage} from '../../services/api/nativeBridge.js'
import {selectCodeView,useCodePreview} from '../../services/chat/codePreview.js'
import {CodeShare,SVGImage} from './CodeTools.js'
import {needsPreviewCDNMirror,prepareAuthorizedHTML,previewCDNs,previewFingerprint,previewGrant,previewNetworkHosts,setPreviewGrant} from '../../services/chat/previewNetwork.js'
import {showToast} from '../base/toastState.js'
import {PreviewNetworkDialog,usePreviewNetworkCopy} from './PreviewNetworkDialog.js'
import styles from './CodeArtifacts.module.css'

// Browser fallback is a static, non-interactive projection. Native uses a
// separate offline browser for JavaScript; never give untrusted HTML the chat bridge.
const staticHTML=(source:string)=>{
  const template=document.createElement('template')
  template.innerHTML=source
  for(const child of template.content.querySelectorAll('script,iframe,frame,frameset,object,embed,portal,base,link,meta,form,noscript,svg,math,template,video,audio,source'))child.remove()
  const blocked=new Set(['srcset','href','ping','action','formaction','background','poster','autofocus','download','data','is'])
  for(const node of template.content.querySelectorAll('*'))
    for(const attr of Array.from(node.attributes))
      if(blocked.has(attr.localName) || attr.name.startsWith('on') ||
        (attr.name==='src' && !/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(attr.value)))
        node.removeAttributeNode(attr)
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; form-action \'none\'; base-uri \'none\'">'+
    '<style>:where(html,body){margin:0;min-height:100%;overflow-wrap:anywhere}body,body>*{box-sizing:border-box;max-width:100%!important;min-width:0!important}img,canvas,video{max-width:100%;height:auto}pre,table{max-width:100%;overflow:auto}</style>'+
    template.innerHTML
}

function PreviewSource({code,language}:{code:string;language:string}){
  const lang=getHighlightLang(language==='svg'?'xml':language)
  const loaded=lang!==null&&isHighlightLoaded(lang)
  const refresh=useReducer((value:number)=>value+1,0)[1]
  useEffect(()=>{
    if(!lang||loaded)return
    let cancelled=false
    void loadHighlight(lang).then(()=>{if(!cancelled)refresh()})
    return ()=>{cancelled=true}
  },[lang,loaded,refresh])
  const colored=useMemo(()=>lang&&loaded&&code.length<=125_000 ? Prism.highlight(code,Prism.languages[lang],lang) : null,
    [code,lang,loaded])
  const css=styles.sideSource+' md-code-block'
  return colored===null ? <pre className={css} data-testid="code-preview-source">{code}</pre> :
    <pre className={css} data-testid="code-preview-source" dangerouslySetInnerHTML={{__html:colored}}/>
}

export function CodePreviewContent({visible,expanded,onExpand,expandLabel}:{
  visible:boolean;expanded:boolean;onExpand:()=>void;expandLabel:string
}) {
  const t=useTranslate()
  const preview=useCodePreview(s=>s.preview)
  const view=useCodePreview(s=>s.view)
  const openSignal=useCodePreview(s=>s.openSignal)
  const networkText=usePreviewNetworkCopy()
  const anchor=useRef<HTMLDivElement>(null)
  const [failure,setFailure]=useState<string|null>(null)
  const [retry,retryPreview]=useReducer((n:number)=>n+1,0)
  const native=Boolean(isNative && preview?.kind==='html')
  const code=preview?.kind==='html'?preview.code:''
  const hosts=useMemo(()=>native?previewNetworkHosts(code):[],[native,code])
  const [identity,setIdentity]=useState<{code:string; hash:string|null}>()
  const [deferred,setDeferred]=useState<number>()
  const [,refreshGrant]=useReducer((n:number)=>n+1,0)
  useEffect(()=>{
    if(hosts.length===0)return
    let active=true
    void previewFingerprint(code).then(hash=>{if(active)setIdentity({code,hash})})
    return ()=>{active=false}
  },[hosts,code])
  const hash=identity?.code===code?identity.hash:undefined
  const authorized=!!hash&&deferred!==openSignal&&previewGrant(hash,hosts)
  const needsConsent=!!hash&&!authorized&&deferred!==openSignal
  const networkWaiting=hosts.length>0&&(hash===undefined||needsConsent)
  const allowNetwork=()=>{
    if(!hash)return
    if(!setPreviewGrant(hash,hosts)){
      setDeferred(openSignal)
      showToast(networkText.error)
    }
    refreshGrant()
  }
  const revokeNetwork=()=>{
    if(!hash)return
    setDeferred(openSignal)
    if(!setPreviewGrant(hash))showToast(networkText.revokeError)
    refreshGrant()
  }
  const lastNative=useRef<string|null>(null)
  useEffect(()=>{
    const id=native ? preview?.id??null : null
    if(lastNative.current&&lastNative.current!==id)
      void sendNativeMessage({op:'codePreviewReset'}).catch(()=>{})
    lastNative.current=id
  },[native,preview?.id])
  useEffect(()=>()=>{if(lastNative.current)void sendNativeMessage({op:'codePreviewReset'}).catch(()=>{})},[])
  const source=useMemo(()=>preview?.kind==='html'&&!native ? staticHTML(preview.code) : '',[native,preview])
  useEffect(()=>{
    const element=anchor.current
    if(!native || !visible || view!=='render' || !preview || !element || networkWaiting)return
    let disposed=false
    let shown=false
    const useMirror=authorized&&needsPreviewCDNMirror(preview.code)
    const browserHosts=hosts.filter(host=>previewCDNs.some(cdn=>cdn===host))
    let preparedHtml=useMirror?undefined:preview.code
    let preparing=false
    let preparationFailed=false
    setFailure(null)
    let frame=0
    let last=''
    const hide=()=>{
      if(!shown)return
      shown=false
      last=''
      void sendNativeMessage({op:'codePreviewHide'}).catch(()=>{})
    }
    const inspect=()=>{
      frame=0
      if(disposed)return
      const rect=element.getBoundingClientRect()
      const x=Math.max(0,rect.left)
      const y=Math.max(0,rect.top)
      const width=Math.min(rect.right,window.innerWidth)-x
      const height=Math.min(rect.bottom,window.innerHeight)-y
      const covered=element.closest('[inert]') || Array.from(document.querySelectorAll('dialog[open], [role="dialog"]:not([hidden]), [role="menu"], [role="listbox"]'))
        .some(other=>!other.contains(element)&&other.getClientRects().length>0)
      if(covered || width<8 || height<8 || getComputedStyle(element).visibility==='hidden'){hide();return}
      if(preparedHtml===undefined){
        if(preparing||preparationFailed)return
        preparing=true
        void prepareAuthorizedHTML(preview.code,()=>!disposed&&!document.hidden&&!!hash&&previewGrant(hash,hosts)).then(html=>{
          if(disposed)return
          preparedHtml=html
          schedule()
        }).catch(()=>{
          if(disposed)return
          preparationFailed=true
          setFailure(preview.id)
        })
        return
      }
      // Native always draws its own accessible handle at the left of its
      // preview. Only forward the localized action, never CSS grip geometry.
      const gripLabel=element.closest('#conversation-details')?.querySelector('[data-right-pane-grip]')?.getAttribute('aria-label')??'Back'
      const next=JSON.stringify([x,y,width,height,gripLabel])
      if(next===last)return
      last=next
      const show=!shown
      shown=true
      void sendNativeMessage(show ? {op:'codePreviewShow',id:preview.id,html:preview.code,...(useMirror&&{renderHtml:preparedHtml}),x,y,width,height,gripLabel,...(authorized&&{networkHosts:browserHosts})} :
        {op:'codePreviewMove',id:preview.id,x,y,width,height,gripLabel}).then(result=>{
          if(disposed||!shown||last!==next)return
          if(!show && result===false){
            // The native surface can be discarded during rotation or a
            // background transition. Recreate only a still-visible preview.
            shown=false
            last=''
            schedule()
          }else if(show){
            setFailure(result===true ? null : preview.id)
            if(result!==true){shown=false;last=''}
          }
        }).catch(()=>{if(!disposed&&show&&last===next){shown=false;last='';setFailure(preview.id)}})
    }
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(inspect)}
    const resize=new ResizeObserver(schedule)
    resize.observe(element)
    // Drawer transforms are not resize events. Observe own ancestor attributes;
    // portal elements (settings/share menus) participate independently.
    const mutations=new MutationObserver(schedule)
    for(let parent:HTMLElement|null=element;parent;parent=parent.parentElement)
      mutations.observe(parent,{attributes:true,attributeFilter:['class','style','hidden','aria-hidden','data-expanded-preview','inert']})
    const portal=new MutationObserver(schedule)
    portal.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','aria-modal','aria-label','role']})
    const onVisibility=()=>{if(document.hidden)hide();else schedule()}
    document.addEventListener('visibilitychange',onVisibility)
    window.addEventListener('focus',schedule)
    window.addEventListener('resize',schedule)
    window.addEventListener('scroll',schedule,true)
    window.visualViewport?.addEventListener('resize',schedule)
    document.addEventListener('transitionend',schedule,true)
    schedule()
    return ()=>{
      disposed=true
      if(frame)cancelAnimationFrame(frame)
      resize.disconnect();mutations.disconnect();portal.disconnect()
      document.removeEventListener('visibilitychange',onVisibility)
      window.removeEventListener('focus',schedule)
      window.removeEventListener('resize',schedule)
      window.removeEventListener('scroll',schedule,true)
      window.visualViewport?.removeEventListener('resize',schedule)
      document.removeEventListener('transitionend',schedule,true)
      hide()
    }
  },[native,preview,visible,view,networkWaiting,authorized,hosts,hash,retry])
  if(!preview)return null
  return <section className={styles.side} data-testid="code-preview-content" aria-label={preview.name}>
    <div className={styles.sideHeader} hidden={expanded}>
      <strong title={preview.name}>{preview.name}</strong>
      {preview.kind==='html'&&<div className={styles.actions}>
        <button type="button" className={styles.action} aria-pressed={view==='render'} onClick={()=>selectCodeView('render')}>{t('codePreview')}</button>
        <button type="button" className={styles.action} aria-pressed={view==='source'} onClick={()=>selectCodeView('source')}>{t('codeSource')}</button>
      </div>}
      {preview.kind==='html'&&!!hash&&hosts.length>0&&<button type="button" className={styles.action}
        aria-label={authorized?networkText.revoke:networkText.managed}
        title={authorized?networkText.revoke:networkText.managed}
        data-preview-network={authorized?'allowed':'offline'}
        onClick={()=>{selectCodeView('render');if(authorized)revokeNetwork();else setDeferred(undefined)}}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
          <circle cx="8" cy="8" r="6"/><ellipse cx="8" cy="8" rx="2.7" ry="6"/><path d="M2 8h12"/>
        </svg>
      </button>}
      {preview.kind==='html' ? <button type="button" className={styles.action} aria-label={expandLabel} title={expandLabel}
        data-preview-expand onClick={()=>{selectCodeView('render');onExpand()}}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button> : <CodeShare code={preview.code} language={preview.kind} />}
    </div>
    {view==='source' ? <PreviewSource code={preview.code} language={preview.kind} /> :
      preview.kind==='svg' ? <SVGImage code={preview.code} /> :
        native ? <div ref={anchor} className={styles.nativeSlot} data-testid="native-code-preview">
          {failure===preview.id ? <div role="status"><p>{authorized&&needsPreviewCDNMirror(code)?networkText.loadError:t('codePreviewFailed')}</p>
            <button type="button" className={styles.action} onClick={retryPreview}>{networkText.retry}</button></div> : <span className={styles.placeholder}>{t('codeRendering')}</span>}
        </div> :
        <iframe title={preview.name} className={styles.frame} sandbox="" referrerPolicy="no-referrer" srcDoc={source} />}
    {native&&visible&&view==='render'&&needsConsent&&<PreviewNetworkDialog hosts={hosts} mirror={needsPreviewCDNMirror(code)} onAllow={allowNetwork}
      onDecline={()=>setDeferred(openSignal)}/>}
  </section>
}
