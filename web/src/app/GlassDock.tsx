import { useCallback, useEffect, useRef, useState } from 'react'
import {showToast} from '../components/base/toastState.js'
import {shareCode} from '../components/code/codeArtifactExport.js'
import {isNative} from '../services/api/nativeBridge.js'
import { closeCodePreview, openCodePreview, openInteractiveCopy, selectCodeView, useCodePreview } from '../services/chat/codePreview.js'
import { useSettings } from '../services/settings.js'

export type Page = 'history' | 'chat' | 'tree' | 'settings' | 'browser'
const pages: Page[] = ['history','chat','tree','settings']
const labels = {
  'zh-CN':['历史','对话','分支','设置'],
  'zh-TW':['歷史','對話','分支','設定'],
  'en-US':['History','Chat','Tree','Settings'],
}

function Glyph({page, selected}:{page:Page; selected:boolean}) {
  return <svg role="presentation" width="22" height="22" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={selected ? 2 : 1.65} strokeLinecap="round" strokeLinejoin="round">
    {page==='history' ? <><path d="M3.5 11a8.6 8.6 0 1 1 1.8 6.5M3 6v5h5" />
      <path d="M12 7v5l3.3 2" /></> :
    page==='chat' ? <path fill={selected?'currentColor':'none'} d="M21 11.6A8.6 8.6 0 0 1 12 20a10 10 0 0 1-4.6-1L3 20.5l1.2-4.4A8.1 8.1 0 0 1 3 11.6a9 8.5 0 0 1 18 0Z"/> :
    page==='tree' ? <><path d="M6 4v11m0 0c0-5 12 0 12-7" />
      <g fill={selected?'currentColor':'none'}><circle cx="18" cy="5.5" r="2.7"/><circle cx="6" cy="18" r="2.7"/></g></> :
    <><path d="m10.3 2-1 2.3-2 .9-2.4-.8-2.1 3.5 1.8 2-.1 3.3L3 15.5 5.3 19l2.3-.6 2.1 1.1.6 2.1h3.6l.9-2.3 2.1-1 2.2.6 2.1-3.5-1.7-2v-3L21 8l-2.1-3.4-2.3.6-2.1-1L13.7 2Z"/>
      <circle cx="12" cy="12" r="3.1" fill={selected?'currentColor':'none'} /></>}
  </svg>
}

export function BrowserDock({back,expand,fullscreen,exitFullscreen,network}:{back:()=>void;expand:()=>void;fullscreen:boolean;exitFullscreen:()=>void;network?:{title:string;action:()=>void}}){
  const view=useCodePreview(s=>s.view)
  const target=useCodePreview(s=>s.target)
  const tabs=useCodePreview(s=>s.tabs)
  const preview=useCodePreview(s=>s.preview)
  const states=useCodePreview(s=>s.states)
  const en=useSettings(s=>s.locale)==='en-US'
  const [menu,setMenu]=useState<'tabs'|'actions'|false>(false)
  const more=useRef<HTMLButtonElement>(null)
  const popup=useRef<HTMLDivElement>(null)
  const busy=en?'Agent is working':'智能体操作中'
  const trigger=useRef<HTMLButtonElement>(null)
  const dismiss=useCallback(()=>{
    setMenu(false)
    const anchor=menu==='tabs'?trigger:more
    anchor.current?.focus({preventScroll:true})
  },[menu])
  useEffect(()=>setMenu(false),[preview?.id])
  useEffect(()=>{
    if(!menu){return}
    const entries=()=>Array.from(popup.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[])
    const current=popup.current?.querySelector<HTMLButtonElement>('[aria-current=page]')??entries()[0]
    current?.focus({preventScroll:true})
    current?.scrollIntoView({block:'nearest'})
    const close=(e:Event)=>{
      if(e instanceof KeyboardEvent&&['ArrowUp','ArrowDown','Home','End','Tab'].includes(e.key)){
        const buttons=entries(),index=buttons.findIndex(b=>b===document.activeElement)
        const step=e.key==='ArrowUp'||(e.key==='Tab'&&e.shiftKey)?-1:1
        e.preventDefault()
        const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+step+buttons.length)%buttons.length
        buttons[next]?.focus()
        return
      }
      if(e instanceof KeyboardEvent&&e.key!=='Escape'){return}
      e.preventDefault();e.stopImmediatePropagation();dismiss()
    }
    document.addEventListener('keydown',close,true)
    document.addEventListener('seekdeck:android-back',close,true)
    return ()=>{document.removeEventListener('keydown',close,true);document.removeEventListener('seekdeck:android-back',close,true)}
  },[menu,dismiss])
  const cover=<div className="sh-pages-cover" data-preview-chrome-modal aria-hidden="true" onClick={dismiss}/>
  const status=(id:string)=>{
    const key=states[id]??'source'
    return (en?{running:'Open',loading:'Loading',source:'Ready',paused:'Paused',evicted:'Paused · reopen',offline:'Offline',error:'Failed'}:
      {running:'已打开',loading:'载入中',source:'已就绪',paused:'已暂停',evicted:'已暂停 · 请重新打开',offline:'离线',error:'加载失败'})[key]
  }
  return <nav className="glass-dock sh-float-dock" data-browser-fullscreen={fullscreen||undefined} aria-label={en?'Browser':'浏览器'}>
    <div className="glass-row sh-browser-bottom">
      <button type="button" className="glass-browser glass-surface" data-browser-back data-preview-chrome
        aria-label={fullscreen?(en?'Show browser controls':'恢复浏览器控件'):(en?'Back to chat':'返回对话')}
        onClick={fullscreen?exitFullscreen:back}>
        <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12H4m7-7-7 7 7 7"/></svg>
      </button>
      {!fullscreen&&<><button ref={trigger} type="button" className="sh-pages-trigger glass-surface" data-preview-chrome aria-haspopup="menu" aria-expanded={menu==='tabs'}
        onClick={()=>setMenu('tabs')}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="6" y="6" width="15" height="15" rx="4"/><path d="M3 16V6a3 3 0 0 1 3-3h10"/></svg>
        <span>{preview?.name}{preview?.copy&&(en?' · Copy':' · 副本')}</span>{target===preview&&target&&<i className="sh-agent-work" role="status" aria-label={busy}/>}
        <small>{tabs.length}</small>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 5-5 5 5"/></svg>
      </button>
      <button ref={more} type="button" aria-label={en?'Page actions':'页面操作'} className="glass-browser glass-surface sh-more"
        data-preview-chrome aria-haspopup="menu" aria-expanded={menu==='actions'} onClick={()=>setMenu('actions')}>
        <svg width="25" height="25" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
      </button>
      </>}
      {!fullscreen&&menu==='actions'&&preview&&<>
        {cover}
        <div ref={popup} role="menu" className="glass-surface sh-pages sh-actions" aria-label={en?'Page actions':'页面操作'}>
          {!preview.reader&&preview.kind==='html'&&<button role="menuitem" type="button"
            onClick={()=>{dismiss();openInteractiveCopy(preview)}}>{en?'Open interactive copy':'打开交互副本'}</button>}
          {!preview.reader&&<button role="menuitem" type="button" onClick={()=>{
            dismiss()
            void shareCode(preview.code,preview.kind).catch(()=>false).then(ok=>{if(!ok){showToast({key:'codeShareFailed',type:'error'})}})
          }}>{en?'Share file':'分享文件'}</button>}
          {!preview.reader&&<button role="menuitem" type="button" onClick={()=>{dismiss();selectCodeView(view==='source'?'render':'source')}}>
            {view==='source'?(en?'Preview':'渲染预览'):(en?'View source':'查看源代码')}</button>}
          {network&&<button role="menuitem" type="button" onClick={()=>{dismiss();network.action()}}>{network.title}</button>}
          {preview.kind==='html'&&<button role="menuitem" type="button" data-preview-expand onClick={()=>{dismiss();selectCodeView('render');expand()}}>{en?'Full screen':'全屏查看'}</button>}
          <button role="menuitem" type="button" onClick={()=>{dismiss();closeCodePreview(preview.id)}}>{en?'Close page':'关闭页面'}</button>
        </div>
      </>}
      {!fullscreen&&menu==='tabs'&&<>
        {cover}
        <div ref={popup} role="menu" className="glass-surface sh-pages" aria-label={en?'Open pages':'已打开的页面'}>
          {tabs.map(tab=><div key={tab.id} data-current={preview===tab||undefined}>
            <button role="menuitem" type="button" aria-current={preview===tab?'page':undefined} onClick={()=>{dismiss();if(preview!==tab){openCodePreview(tab)}}}>
              <span>{tab.name}{tab.copy&&(en?' · Copy':' · 副本')}</span><small>{tab===target&&<i className="sh-agent-work" aria-hidden="true"/>}{tab.reader?(en?'Reader':'只读网页'):tab.kind.toUpperCase()} · {tab===target?busy:isNative?status(tab.id):(en?'Static':'静态预览')}</small></button>
            <button type="button" role="menuitem" aria-label={(en?'Close ':'关闭 ')+tab.name+(tab.copy?(en?' · Copy':' · 副本'):'')} onClick={()=>{dismiss();closeCodePreview(tab.id)}}>×</button>
          </div>)}
        </div>
      </>}
    </div>
  </nav>
}

export function GlassDock({page,go,historyExpanded}:{page:Page; go:(page:Page)=>void; historyExpanded?:boolean}) {
  const locale = useSettings(s=>s.locale)
  const show=useCodePreview(s=>s.agentMode&&(!!s.tabs.length||s.calls>0))
  const working=useCodePreview(s=>s.calls>0)
  const ready=useCodePreview(s=>!!s.tabs.length)
  if(page==='browser'){return <div id="sh-browser-controls" />}
  return <nav className="glass-dock" aria-label={locale==='en-US'?'Main':'主导航'}>
    <div className="glass-row" data-with-browser={show||undefined}>
      <button type="button" className="glass-browser glass-surface" disabled={!ready} hidden={!show}
        data-working={working||undefined} onClick={()=>go('browser')}
        aria-label={locale==='en-US'?'Browser':locale==='zh-TW'?'瀏覽器':'浏览器'}>
        <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="12" cy="12" r="9.5"/><path d="m16.6 7.4-2.8 6.4-6.4 2.8 2.8-6.4z"/><path d="m16.6 7.4-2.8 6.4-3.6-3.6z" fill="currentColor"/>
        </svg>
      </button>
    <div className="glass-rail glass-surface" data-active={page}>
      <div aria-hidden="true" className="glass-lens" style={{left:(pages.indexOf(page)*20)+'%'}}><i key={page}/></div>
      {pages.map((id,i)=><button type="button" data-glass-tab={id} key={id}
        aria-current={page===id?'page':undefined}
        aria-expanded={id==='history'?historyExpanded:undefined}
        aria-controls={id==='history'&&historyExpanded?'tablet-history-panel':undefined} aria-label={labels[locale][i]} onClick={()=>go(id)}>
        <Glyph page={id} selected={page===id || (id==='history' && !!historyExpanded)}/><span>{labels[locale][i]}</span>
      </button>)}
    </div>
    </div>
  </nav>
}
