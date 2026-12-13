import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from '../base/anchored.js'
import { IconCheckOutline16, IconChevronDownOutline14, IconSearchOutline16 } from '../base/icons.js'
import { useChatStore, conversationRoute } from '../../services/chat/store.js'
import { useModelCatalog, availableEfforts, getCatalogModel, getModelConfig, sameBinding,
  bindingKey, setDefaultBinding, setModelEffort, type Effort, type ModelConfig } from '../../services/models/catalog.js'
import { useModelText } from '../settings/modelStrings.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { useSettings, setThinking } from '../../services/settings.js'
import { isNative, useNativeProvider } from '../../services/api/nativeBridge.js'

export const Plus = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">
  <path d="M4 12h16M12 4v16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>

/** Locally drawn family marks. Model names are never sent to an icon service. */
const Mark = ({model}:{model?: ModelConfig}) => {
  const name = (model?.modelId || '').split('/').at(-1)!.toLowerCase()
  return <span className="glass-mark" aria-hidden="true">
    {/^gpt|^o[134]/.test(name) ? <svg width="19" height="19" viewBox="-12 -12 24 24" fill="none" stroke="currentColor" strokeWidth="1.35">
      {[0,60,120,180,240,300].map(a=><path key={a} transform={'rotate('+a+')'} d="M0 4 4 2V-5a4.7 4.7 0 0 0-9.1-1.7"/>)}
    </svg> : /claude|sonnet|opus|haiku/.test(name) ? <svg width="19" height="19" viewBox="-10 -10 20 20" stroke="#ec966e" strokeWidth="1.6">
      {[0,24,51,73,98,121,148].map(a=><path key={a} transform={'rotate('+a+')'} d="M0 -9V9"/>)}
    </svg> : name.startsWith('gemini') ? <svg width="19" height="19" viewBox="0 0 20 20">
      <path fill="#98b9ff" d="M10 0Q11 9 20 10Q11 11 10 20Q9 11 0 10Q9 9 10 0"/>
    </svg> : <b>{Array.from(name || model?.providerLabel || 'D')[0]?.toUpperCase()}</b>}
  </span>
}

const copy = {
  'zh-CN':{search:'搜索模型', empty:'未找到匹配的模型', back:'返回模型列表', lock:'本次对话已锁定模型', effort:'思考等级'},
  'zh-TW':{search:'搜尋模型', empty:'找不到相符的模型', back:'返回模型列表', lock:'此對話已鎖定模型', effort:'思考等級'},
  'en-US':{search:'Search models', empty:'No matching models', back:'Back to models', lock:'Model locked for this chat', effort:'Effort'},
}
const caption = (effort?:Effort) => effort && effort[0]!.toUpperCase()+effort.slice(1)

/** Grow up from the pill's bottom edge. The two panels scroll separately, with
 * a common baseline and no horizontal overlap, even above the soft keyboard. */
function usePillMenu(open:boolean) {
  const anchorRef=useRef<HTMLButtonElement>(null)
  const floatingRef=useRef<HTMLDivElement>(null)
  const [compact,setCompact]=useState(true)
  useLayoutEffect(()=>{
    const anchor=anchorRef.current
    const menu=floatingRef.current
    if(!open || !anchor || !menu) return
    const viewport=window.visualViewport
    const update=()=>{
      const rect=anchor.getBoundingClientRect()
      const style=getComputedStyle(menu)
      const inset=(value:string)=>Math.max(8,parseFloat(value)||0)
      const left=(viewport?.offsetLeft??0)+inset(style.scrollPaddingLeft)
      const right=(viewport?.offsetLeft??0)+(viewport?.width??innerWidth)-inset(style.scrollPaddingRight)
      const top=(viewport?.offsetTop??0)+inset(style.scrollPaddingTop)
      const bottom=(viewport?.offsetTop??0)+(viewport?.height??innerHeight)-inset(style.scrollPaddingBottom)
      const baseline=Math.min(bottom,Math.max(rect.bottom,top+100))
      const room=right-left
      setCompact(room<450)
      menu.style.maxWidth=Math.max(0,room)+'px'
      menu.style.maxHeight=Math.max(0,Math.min(414,baseline-top))+'px'
      menu.style.bottom=innerHeight-baseline+'px'
      menu.style.left=Math.max(left,Math.min(rect.left,right-menu.offsetWidth))+'px'
      menu.style.setProperty('--trigger-width',rect.width+'px')
    }
    update()
    const observer=new ResizeObserver(update)
    observer.observe(menu)
    observer.observe(anchor)
    viewport?.addEventListener('resize',update)
    viewport?.addEventListener('scroll',update)
    window.addEventListener('resize',update)
    window.addEventListener('scroll',update,true)
    return ()=>{
      observer.disconnect()
      viewport?.removeEventListener('resize',update)
      viewport?.removeEventListener('scroll',update)
      window.removeEventListener('resize',update)
      window.removeEventListener('scroll',update,true)
    }
  },[open])
  return {anchorRef,floatingRef,compact}
}

export function ComposerChoice({sessionId, disabled}:{sessionId:string|null;disabled:boolean}) {
  const t=useModelText()
  const ui=copy[useSettings(s=>s.locale)]
  const state=useModelCatalog()
  const legacy=useNativeProvider(s=>s.status?.model)
  const locked=useChatStore(s=>sessionId!==null && Boolean(
    s.sessionCache[sessionId]?.modelBinding || s.sessionCache[sessionId]?.messages.length))
  const model=conversationRoute(sessionId)
  const deep=useSettings(s=>s.thinking)
  const level=(entry?:ModelConfig)=>deep ? entry?.deepEffort : entry?.ordinaryEffort
  const name=model?.label || model?.modelId || (state.ready?t('modelChoose'):legacy||'DeepSeek')
  const label=caption(level(model)) || t('effortDefault')
  const [shown,setShown]=useState(false)
  const [query,setQuery]=useState('')
  const [target,setTarget]=useState<string>()
  const id=useId()
  const {anchorRef,floatingRef,compact}=usePillMenu(shown)
  const close=(focus=false)=>{
    setShown(false)
    setTarget(undefined)
    setQuery('')
    if(focus)anchorRef.current?.focus({preventScroll:true})
  }
  const entries=shown&&!locked ? state.favorites.flatMap(binding=>getModelConfig(binding)??[]) : []
  if(shown && !locked && model && !entries.some(item=>sameBinding(model,item)))entries.unshift(model)
  const filtered=entries.filter(item=>[item.label,item.modelId,item.providerLabel].some(value=>
    value?.toLowerCase().includes(query.trim().toLowerCase())))
  const selected=locked ? model : filtered.find(item=>bindingKey(item)===target)
  const choices:Effort[]=selected ? [
    ...(selected.canDisableThinking?['off' as const]:[]),
    ...availableEfforts(getCatalogModel(state,selected)),
  ] : []
  const pendingFocus=useRef<'models'|'levels'|null>(null)
  const focusPanel=(kind:'models'|'levels')=>{
    const levels=kind==='levels'
    const panel=floatingRef.current?.querySelector<HTMLElement>(levels?'[data-effort-panel]':'[data-model-panel]')
    const button=panel?.querySelector<HTMLButtonElement>('button[aria-pressed=true]') ??
      panel?.querySelector<HTMLButtonElement>('button[aria-pressed]')
    ;(button??panel)?.focus()
  }
  useLayoutEffect(()=>{
    if(shown&&pendingFocus.current)focusPanel(pendingFocus.current)
    pendingFocus.current=null
  })
  const restore=()=>{
    pendingFocus.current='models'
    setTarget(undefined)
  }
  const back=()=>selected&&!locked ? restore() : close(true)
  useEffect(()=>{
    const dismiss=()=>close()
    document.addEventListener('seekdeck:leave-chat',dismiss)
    return ()=>document.removeEventListener('seekdeck:leave-chat',dismiss)
  },[])
  useDismiss(shown,[anchorRef,floatingRef],()=>close())
  useLayoutEffect(()=>{
    if(!shown)return
    if(disabled){close();return}
    floatingRef.current?.focus({preventScroll:true})
  },[shown,disabled])
  useEffect(()=>{
    if(!shown)return
    const handle=(e:Event)=>{e.preventDefault();back()}
    document.addEventListener('seekdeck:android-back',handle)
    return ()=>document.removeEventListener('seekdeck:android-back',handle)
  })
  const selectModel=(entry:ModelConfig)=>{
    if(locked||sameBinding(entry,model))return
    const binding=state.favorites.find(item=>sameBinding(item,entry))
    if(binding)setDefaultBinding(binding)
  }
  const openLevels=(entry:ModelConfig,action:'preview'|'enter'|'pick')=>{
    // Hover and ArrowRight are navigation only, never preference writes.
    if(action==='pick')selectModel(entry)
    const key=bindingKey(entry)
    if(action!=='preview'){
      if(target===key)focusPanel('levels')
      else pendingFocus.current='levels'
    }
    setTarget(key)
  }
  const keys=(event:KeyboardEvent<HTMLDivElement>)=>{
    if(event.nativeEvent.isComposing)return
    const el=event.target as HTMLElement
    if(event.key==='Escape'||event.key==='ArrowLeft'&&el.closest('[data-effort-panel]')&&!locked){
      event.stopPropagation()
      event.preventDefault()
      back()
      return
    }
    if(event.key==='Tab'){
      const items=event.currentTarget.querySelectorAll('button:not(:disabled),input')
      if(event.shiftKey ? el===items[0]||el===event.currentTarget : el===items[items.length-1])close(true)
      return
    }
    if(event.key==='ArrowRight' && el.hasAttribute('data-choice-row')){
      event.preventDefault()
      const item=filtered.find(it=>bindingKey(it)===el.dataset.choiceRow)
      if(item)openLevels(item,'enter')
      return
    }
    if(!['ArrowDown','ArrowUp'].includes(event.key))return
    const levels=locked||el.closest('[data-effort-panel]')
    const selector=levels?'[data-level]':'[data-choice-row]'
    const rows=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(selector))
    if(!rows.length)return
    event.preventDefault()
    const current=rows.indexOf(el as HTMLButtonElement)
    const next=event.key==='ArrowDown'?current+1:current<=0?rows.length-1:current-1
    rows[next%rows.length]?.focus()
  }
  const manage=()=>{close();openSettings(isNative?'conversation':'data')}
  return <>
    <button className="glass-choice" type="button" data-model-effort ref={anchorRef}
      aria-haspopup="dialog" disabled={disabled} aria-expanded={shown}
      aria-label={name+' · '+label} aria-controls={shown?id:undefined} onClick={()=>shown?close():setShown(true)}>
      <Mark model={model}/>
      <strong>{name}</strong><span className="glass-level">{label}</span><IconChevronDownOutline14/>
    </button>
    {shown && createPortal(<div ref={floatingRef} tabIndex={-1} id={id} data-choice-menu
      role="dialog" aria-label={t('conversation')} className="glass-popover glass-chooser" onKeyDown={keys}>
      {!locked && !(compact&&selected) && <div className="glass-surface glass-model-pane" data-model-panel>
        <label className="glass-filter">
          <IconSearchOutline16/>
          <input type="search" value={query} placeholder={ui.search} aria-label={ui.search} autoComplete="off"
            onChange={event=>{setQuery(event.currentTarget.value);setTarget(undefined)}}/>
        </label>
        {filtered.map(item=>{
          const key=bindingKey(item)
          const duplicate=entries.some(other=>other!==item && other.label===item.label)
          const title=item.label||item.modelId
          const tag=duplicate?title+' · '+item.providerLabel:title
          return <button className="glass-model-row" type="button" data-choice-row={key} key={key}
            title={item.providerLabel+' · '+item.modelId} aria-expanded={target===key}
            aria-pressed={sameBinding(item,model)} aria-controls={target===key?id+'-effort':undefined}
            onPointerMove={event=>{if(event.pointerType==='mouse'&&!compact&&target!==key)openLevels(item,'preview')}}
            onClick={()=>openLevels(item,'pick')}>
            <Mark model={item}/>
            <span className="glass-name">{tag}</span>
            <span className="glass-level">{caption(level(item))||t('effortDefault')}</span>
            {sameBinding(item,model)&&<IconCheckOutline16/>}
          </button>
        })}
        {!filtered.length && <p>{entries.length?ui.empty:t('modelFavoriteFirst')}</p>}
        {!entries.length && <button type="button" className="glass-option glass-manage" onClick={manage}>{t('models')} ›</button>}
      </div>}
      {(selected||locked) && <div className="glass-surface glass-efforts" data-effort-panel id={id+'-effort'}
        data-wide={!locked&&!compact} tabIndex={-1} role="group" aria-label={ui.effort}>
        {locked ? <div className="glass-locked"><strong>{name}</strong><span>{ui.lock}</span></div> : null}
        {compact&&!locked ? <button type="button" className="glass-back" aria-label={ui.back} onClick={restore}>
          <IconChevronDownOutline14/><span>{selected?.label||selected?.modelId}</span></button> : null}
        <h3>{ui.effort}</h3>
        {choices.map(choice=><button key={choice} type="button" data-level={choice} aria-label={choice}
          aria-pressed={level(selected)===choice} onClick={()=>{
            if(!selected)return
            selectModel(selected)
            const normal=choice==='off'||!deep
            setModelEffort(selected,normal?'ordinary':'deep',choice)
            if(deep&&normal)setThinking(false)
            close(true)
          }}>
          {caption(choice)}{level(selected)===choice&&<IconCheckOutline16/>}
        </button>)}
        {!choices.length && <p>{t('effortDefault')}</p>}
      </div>}
    </div>,document.body)}
  </>
}
