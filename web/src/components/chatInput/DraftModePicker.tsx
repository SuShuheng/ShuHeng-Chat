import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react'
import {chooseDraftMode,useAgentPreferences,useDraftMode} from '../../services/chat/agentPreferences.js'
import {useSettings} from '../../services/settings.js'
import {ModeGlyph} from '../base/ModeGlyph.js'
import './draftModePicker.css'

const modes = ['simple','agent'] as const

export function DraftModePicker({disabled,onChoose}:{disabled:boolean;onChoose:(keyboard:boolean)=>void}){
  const enabled=useAgentPreferences(s=>s.enabled)
  const next=useDraftMode(s=>s.next)
  const selected=next??'simple'
  const locale=useSettings(s=>s.locale)
  const names=locale==='en-US'?{simple:'Chat',agent:'Agent'}:{simple:'聊天',agent:'智能代理'}
  const label=locale==='en-US'?'Conversation mode':locale==='zh-TW'?'對話模式':'对话模式'
  const defaultLabel=locale==='en-US'?'Default: Chat':locale==='zh-TW'?'預設：聊天':'默认：聊天'
  const [open,setOpen]=useState(false)
  const shell=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const menu=useRef<HTMLDivElement>(null)
  const list=useId()
  const description=next===null?defaultLabel:names[selected]
  const displayed=enabled&&open&&!disabled
  useLayoutEffect(()=>{
    if(displayed){menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({preventScroll:true})}
    else if(open){setOpen(false)}
  },[displayed,open])
  useEffect(()=>{
    if(!displayed){return}
    const dismiss=()=>setOpen(false)
    const outside=(event:Event)=>{
      if(event.target instanceof Node&&!shell.current?.contains(event.target)){dismiss()}
    }
    const back=(event:Event)=>{
      if(event.defaultPrevented||(event instanceof globalThis.KeyboardEvent&&event.key!=='Escape')){return}
      event.preventDefault()
      event.stopImmediatePropagation()
      dismiss()
      trigger.current?.focus({preventScroll:true})
    }
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    document.addEventListener('keydown',back,true)
    document.addEventListener('seekdeck:android-back',back,true)
    document.addEventListener('seekdeck:leave-chat',dismiss)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      document.removeEventListener('keydown',back,true)
      document.removeEventListener('seekdeck:android-back',back,true)
      document.removeEventListener('seekdeck:leave-chat',dismiss)
    }
  },[displayed])
  if(!enabled){return null}
  const keys=(event:KeyboardEvent<HTMLDivElement>)=>{
    const choices=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button')??[])
    if(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Home'||event.key==='End'){
      event.preventDefault()
      if(event.key==='Home'||event.key==='End'){choices[event.key==='Home'?0:1]?.focus();return}
      choices[document.activeElement===choices[0]?1:0]?.focus()
    }
  }
  // WebKit sends focus to the focusable <main> on mouse-down (including
  // compatibility mouse events after a tap). That outside focus used to
  // unmount the menu before click. Keep activation on click, not pointer-down:
  // scrolling, cancelling a tap, and keyboard activation must stay distinct.
  return <div className="draft-mode" ref={shell} onMouseDown={event=>{
    if(event.button===0&&event.target instanceof Element&&event.target.closest('button'))event.preventDefault()
  }}>
    <button type="button" ref={trigger} className="draft-mode-trigger glass-surface" data-mode-trigger
      aria-label={label} aria-description={description} title={label+' · '+description} disabled={disabled}
      aria-haspopup="menu" aria-expanded={displayed} aria-controls={displayed?list:undefined}
      onClick={()=>setOpen(value=>!value)}>
      <ModeGlyph mode={selected}/>
    </button>
    {displayed&&<div ref={menu} id={list} className="draft-mode-menu glass-surface" role="menu" aria-label={label} onKeyDown={keys}>
      {modes.map(mode=><button type="button" key={mode} data-chat-mode={mode} role="menuitemradio" aria-checked={mode===selected} onClick={event=>{
        setOpen(false)
        chooseDraftMode(mode)
        onChoose(event.detail===0)
      }}><ModeGlyph mode={mode}/><span>{names[mode]}</span></button>)}
    </div>}
  </div>
}
