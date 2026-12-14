import {useEffect,useMemo,useReducer,useRef,useState} from 'react'
import Prism from 'prismjs'
import {getHighlightLang,isHighlightLoaded,loadHighlight} from '../../services/markdown/highlight.js'
import {useTranslate} from '../../i18n/index.js'
import {isNative,sendNativeMessage} from '../../services/api/nativeBridge.js'
import {useSettings} from '../../services/settings.js'
import {useAgentPreferences} from '../../services/chat/agentPreferences.js'
import {createPortal} from 'react-dom'
import {showBrowser} from '../../services/chat/codePreview.js'
import {BrowserDock} from '../../app/GlassDock.js'
import {browserToken,selectCodeView,useCodePreview,pageStatus,dropSurface} from '../../services/chat/codePreview.js'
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

function BrowserGlow(){
  return <div className="sh-browser-glow" aria-hidden="true"/>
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

export function CodePreviewContent({visible,expanded,onExpand,onExitFullscreen,expandLabel}:{
  visible:boolean;expanded:boolean;onExpand:()=>void;onExitFullscreen:()=>void;expandLabel:string
}) {
  const t=useTranslate()
  const preview=useCodePreview(s=>s.preview)
  const standalone=useCodePreview(s=>s.agentMode)
  const tabs=useCodePreview(s=>s.tabs)
  const network=useAgentPreferences(s=>s.enabled&&s.browser&&s.network)
  const controlled=standalone
  const observing=useCodePreview(s=>!!s.target&&s.target===s.preview)
  const view=useCodePreview(s=>s.view)
  const openSignal=useCodePreview(s=>s.openSignal)
  const networkText=usePreviewNetworkCopy()
  const anchor=useRef<HTMLDivElement>(null)
  const [floatingReady,setFloatingReady]=useState<string>()
  const [failure,setFailure]=useState<string|null>(null)
  const [retry,retryPreview]=useReducer((n:number)=>n+1,0)
  const evicted=useCodePreview(s=>s.preview!=null&&s.states[s.preview.id]==='evicted')
  const en=useSettings(s=>s.locale)==='en-US'
  const native=Boolean(isNative && preview?.kind==='html')
  const code=preview?.kind==='html'?preview.code:''
  const hosts=useMemo(()=>native&&!preview?.reader&&(!standalone||network)?previewNetworkHosts(code):[],[native,code,standalone,network,preview?.reader])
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
  const authorized=hosts.length>0&&!!hash&&deferred!==openSignal&&previewGrant(hash,hosts)
  const needsConsent=hosts.length>0&&!!hash&&!authorized&&deferred!==openSignal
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
  useEffect(()=>{
    const element=anchor.current
    if(!native || evicted || !visible || view!=='render' || !preview || !element || networkWaiting)return
    let disposed=false
    let shown=false
    const useMirror=authorized&&needsPreviewCDNMirror(preview.code)
    const browserHosts=standalone?[]:hosts.filter(host=>previewCDNs.some(cdn=>cdn===host))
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
      setFloatingReady(undefined)
      void sendNativeMessage({op:'codePreviewHide',id:preview.id}).catch(()=>{})
    }
    const inspect=()=>{
      frame=0
      if(disposed||useCodePreview.getState().states[preview.id]==='evicted')return
      const rect=element.getBoundingClientRect()
      const x=Math.max(0,rect.left)
      const y=Math.max(0,rect.top)
      const width=Math.min(rect.right,window.innerWidth)-x
      const height=Math.min(rect.bottom,window.innerHeight)-y
      const browser=standalone&&!!element.closest('[data-page=browser]')
      const chrome=browser?document.getElementById('sh-browser-controls'):null
      const covered=element.closest('[inert]') || Array.from(document.querySelectorAll('dialog[open], [role="dialog"]:not([hidden]), [role="menu"], [role="listbox"]'))
        .some(other=>!other.contains(element)&&!chrome?.contains(other)&&other.getClientRects().length>0)
      const controls=chrome?Array.from(chrome.querySelectorAll('[data-preview-chrome]')).flatMap(node=>{
        const r=node.getBoundingClientRect()
        return r.width>0&&r.height>0?[{x:r.x,y:r.y,width:r.width,height:r.height}]:[]
      }):undefined
      const intercept=!!chrome?.querySelector('[data-preview-chrome-modal]')
      if((browser&&!controls?.length)||document.hidden||width<8||height<8||covered||getComputedStyle(element).visibility==='hidden'){hide();return}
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
          pageStatus(preview,'error')
          setFailure(preview.id)
        })
        return
      }
      // Native always draws its own accessible handle at the left of its
      // preview. Only forward the localized action, never CSS grip geometry.
      const gripLabel=element.closest('#conversation-details')?.querySelector('[data-right-pane-grip]')?.getAttribute('aria-label')??'Back'
      const next=JSON.stringify([x,y,width,height,gripLabel,controls,intercept])
      if(next===last)return
      last=next
      const show=!shown
      shown=true
      const layout={...(browser&&{floating:true,controls,intercept}),x,y,width,height,gripLabel}
      void sendNativeMessage(show ? {op:'codePreviewShow',id:preview.id,html:preview.code,...(controlled&&{token:browserToken(preview)}),...(useMirror&&{renderHtml:preparedHtml}),...layout,...(authorized&&{networkHosts:browserHosts})} :
        {op:'codePreviewMove',id:preview.id,...(controlled&&{token:browserToken(preview)}),...layout}).then(result=>{
          if(disposed||!shown||last!==next||useCodePreview.getState().states[preview.id]==='evicted')return
          if(!show && result===false){
            // A rejected geometry may park the native surface. Make the app
            // opaque again until a fresh, current foreground placement wins.
            setFloatingReady(undefined)
            shown=false
            last=''
            schedule()
          }else if(show||result===true){
            pageStatus(preview,result===true?'running':'error')
            setFailure(result===true ? null : preview.id)
            if(browser&&result===true){setFloatingReady(preview.id)}
            if(result!==true){shown=false;last=''}
          }
        }).catch(()=>{if(!disposed&&show&&last===next&&useCodePreview.getState().states[preview.id]!=='evicted'){shown=false;last='';pageStatus(preview,'error');setFailure(preview.id)}})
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
    const chrome=document.getElementById('sh-browser-controls')
    if(chrome)resize.observe(chrome)
    portal.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','aria-modal','aria-label','role','data-browser-fullscreen']})
    const onVisibility=()=>{if(document.hidden)hide();else schedule()}
    document.addEventListener('visibilitychange',onVisibility)
    window.addEventListener('focus',schedule)
    window.addEventListener('resize',schedule)
    window.addEventListener('scroll',schedule,true)
    window.visualViewport?.addEventListener('resize',schedule)
    document.addEventListener('transitionend',schedule,true)
    document.addEventListener('animationend',schedule,true)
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
      document.removeEventListener('animationend',schedule,true)
      hide()
    }
  },[native,preview,visible,evicted,view,networkWaiting,authorized,hosts,hash,retry,standalone,controlled])
  const [mount,setMount]=useState<HTMLElement|null>(null)
  useEffect(()=>setMount(visible&&standalone?document.getElementById('sh-browser-controls'):null),[visible,standalone])
  if(!preview)return null
  return <section className={styles.side} data-testid="code-preview-content" aria-label={preview.name} data-observing={observing||undefined}
    data-preview-floating-native={visible&&standalone&&native&&view==='render'&&floatingReady===preview.id&&!evicted&&!networkWaiting||undefined}>
    {visible&&standalone&&observing&&!native&&<BrowserGlow/>}
    {standalone&&mount&&visible&&createPortal(<BrowserDock fullscreen={expanded} exitFullscreen={onExitFullscreen} back={()=>showBrowser(false)} expand={onExpand}
      network={!!hash&&hosts.length?{title:authorized?networkText.revoke:networkText.managed,
        action:()=>{selectCodeView('render');if(authorized)revokeNetwork();else setDeferred(undefined)}}:undefined}/>,mount)}
    <div className={styles.sideHeader} hidden={expanded||standalone}>
      <strong title={preview.name}>{preview.name}</strong>
      {preview.kind==='html'&&!preview.reader&&<div className={styles.actions}>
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
          {evicted ? <div role="status">
            <p>{en?'Page paused because its renderer stopped.':'网页渲染已暂停。'}</p>
            <button type="button" className={styles.action} onClick={()=>{dropSurface(preview.id);pageStatus(preview,'loading');retryPreview()}}>{en?'Reopen page':'重新打开'}</button>
          </div> : failure===preview.id ? <div role="status"><p>{authorized&&needsPreviewCDNMirror(code)?networkText.loadError:t('codePreviewFailed')}</p>
            <button type="button" className={styles.action} onClick={()=>{dropSurface(preview.id);retryPreview()}}>{networkText.retry}</button></div> : <span className={styles.placeholder}>{t('codeRendering')}</span>}
        </div> :
        null}
    {!native&&tabs.filter(t=>t.kind==='html').map(tab=>
      <iframe key={tab.id} hidden={tab!==preview||view!=='render'} style={tab!==preview||view!=='render'?{display:'none'}:undefined}
        title={tab.name} tabIndex={observing?-1:undefined} aria-hidden={observing||undefined} className={styles.frame} sandbox="" referrerPolicy="no-referrer" srcDoc={staticHTML(tab.code)} />)}
    {native&&visible&&!evicted&&view==='render'&&needsConsent&&<PreviewNetworkDialog hosts={hosts} mirror={needsPreviewCDNMirror(code)} onAllow={allowNetwork}
      onDecline={()=>setDeferred(openSignal)}/>}
  </section>
}
