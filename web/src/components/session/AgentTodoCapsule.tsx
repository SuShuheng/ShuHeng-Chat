import {useLayoutEffect,useRef,useState,useId} from 'react'
import {useSettings} from '../../services/settings.js'
import {useAgentPreferences} from '../../services/chat/agentPreferences.js'
import type {AgentPlan} from '../../services/chat/agentPlan.js'
import type {Session} from '../../services/chat/types.js'
import {HeaderMarquee} from './HeaderMarquee.js'
import './agentTodoCapsule.css'

type Tone='pending'|'active'|'done'|'blocked'|'interrupted'
type Snapshot={title:string;tone:Tone}

const copy={
  'zh-CN':{name:'任务清单',planning:'正在规划…',pending:'等待',active:'进行中',done:'已完成',blocked:'受阻',interrupted:'已中断'},
  'zh-TW':{name:'任務清單',planning:'正在規劃…',pending:'等待',active:'進行中',done:'已完成',blocked:'受阻',interrupted:'已中斷'},
  'en-US':{name:'Tasks',planning:'Planning…',pending:'Waiting',active:'In progress',done:'Done',blocked:'Blocked',interrupted:'Interrupted'},
}

function Ring({tone}:{tone:Tone}){
  return <svg className="agent-todo-ring" data-tone={tone} width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <circle className="agent-todo-ring-track" cx="10" cy="10" r="7.5"/>
    {tone==='active'
      ? <circle className="agent-todo-ring-arc" cx="10" cy="10" r="7.5" strokeDasharray="27 50" />
      : tone==='pending'?<circle cx="10" cy="10" r="2" fill="currentColor" stroke="none"/>
      : tone==='done'?<path d="m6.5 10 2.3 2.4 4.5-4.8"/>
      : tone==='blocked'?<><path d="M10 6.6v3.7"/><circle cx="10" cy="13" r=".8" fill="currentColor" stroke="none"/></>
      : <path d="M7 10h6"/>}
  </svg>
}

// The ring has a bounded visual hand-off, but the plan, list and accessibility
// text are always sourced directly from the Loop. Only accepted state transitions
// cause cues; token deltas and unrelated re-renders do not reset them.
function useTodoCue(plan:AgentPlan,live:boolean,planningLabel:string){
  const [cue,setCue]=useState<Snapshot>()
  const previous=useRef<{plan:AgentPlan;live:boolean}>()
  const timers=useRef<ReturnType<typeof setTimeout>[]>([])
  const {phase,version}=plan
  useLayoutEffect(()=>{
    const clear=()=>{timers.current.forEach(clearTimeout);timers.current=[]}
    clear()
    const before=previous.current
    previous.current={plan,live}
    const canAnimate=!window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if(!canAnimate||phase==='interrupted'||(!live&&!before?.live)){
      setCue(undefined)
      return clear
    }
    const completed=plan.items.findLast((item,i)=>item.state==='done'&&(
      before?.plan.items[i]?.state!=='done'||(!live&&before?.live&&phase==='done'&&before.plan.phase==='done')))
    const current=plan.items.find(item=>item.state==='active')
    const activeChanged=!!current&&before?.plan.items.find(item=>item.state==='active')?.title!==current.title
    const wait=()=>{
      if(activeChanged&&current&&live){
        setCue({title:current.title,tone:'pending'})
        timers.current.push(setTimeout(()=>setCue(undefined),160))
      } else {setCue(undefined)}
    }
    if(completed&&before?.live&&(live||phase==='done')){
      setCue({title:completed.title,tone:'done'})
      timers.current.push(setTimeout(wait,480))
    } else if(live&&activeChanged){wait()}
    else {setCue(undefined)}
    return clear
    // Plan objects may be reconstructed during streaming; version and phase
    // are the accepted state identities. The closure needs only this snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[phase,version,live])
  if(!live){return {cue,current:undefined}}
  const active=plan.items.find(item=>item.state==='active')
  const blocked=plan.items.some(item=>item.state==='blocked')
  const current:Snapshot=active?{title:active.title,tone:'active'}:
    phase==='planning'?{title:planningLabel,tone:'pending'}:
    phase==='interrupted'?{title:planningLabel,tone:'interrupted'}:
    {title:planningLabel,tone:blocked?'blocked':'done'}
  return {cue,current}
}

function LiveTodo({plan,live}:{plan:AgentPlan;live:boolean}){
  const labels=copy[useSettings(s=>s.locale)]
  const blocked=plan.items.some(item=>item.state==='blocked')
  const label=plan.phase==='done'?blocked?labels.blocked:labels.done:plan.phase==='interrupted'?labels.interrupted:labels.planning
  const {cue,current}=useTodoCue(plan,live,label)
  const shell=useRef<HTMLDivElement>(null)
  const button=useRef<HTMLButtonElement>(null)
  const popup=useRef<HTMLDivElement>(null)
  const id=useId()
  const display=cue??current
  const [open,setOpen]=useState(false)
  const keyboard=useRef(false)
  const expanded=!!display&&open
  useLayoutEffect(()=>{
    if(!expanded){return}
    if(keyboard.current){popup.current?.focus({preventScroll:true})}
    const dismiss=(restore=false)=>{
      setOpen(false)
      if(restore){button.current?.focus({preventScroll:true})}
    }
    const outside=(e:Event)=>{
      if(e.target instanceof Node&&!shell.current?.contains(e.target)){dismiss()}
    }
    const back=(e:Event)=>{
      if(e.defaultPrevented||(e instanceof KeyboardEvent&&e.key!=='Escape')||
          document.querySelector('dialog[open],[aria-modal=true],[role=menu],[role=listbox]')){return}
      e.preventDefault()
      e.stopImmediatePropagation()
      dismiss(true)
    }
    const leave=()=>dismiss()
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    document.addEventListener('keydown',back,true)
    document.addEventListener('seekdeck:android-back',back,true)
    document.addEventListener('seekdeck:leave-chat',leave)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      document.removeEventListener('keydown',back,true)
      document.removeEventListener('seekdeck:android-back',back,true)
      document.removeEventListener('seekdeck:leave-chat',leave)
    }
  },[expanded])
  if(!display){return null}
  const authoritative=current??{title:label,tone:blocked?'blocked':'done'}
  const summary=labels.name+' · '+labels[authoritative.tone]+': '+authoritative.title
  const complete=plan.items.filter(item=>item.state==='done').length
  return <div ref={shell} className="agent-todo-slot" data-agent-capsule>
    <button ref={button} type="button" className="agent-todo-trigger glass-surface" aria-expanded={expanded} aria-controls={expanded?id:undefined}
       aria-label={summary} title={summary} onClick={event=>{keyboard.current=event.detail===0;setOpen(value=>!value)}} data-agent-tone={display.tone}>
      <Ring tone={display.tone}/>
      <HeaderMarquee key={display.title} text={display.title} decorative/>
      <svg className="agent-todo-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
    </button>
    {expanded&&<div id={id} ref={popup} className="agent-todo-popup glass-surface" role="region" aria-label={labels.name} tabIndex={-1}>
      <div className="agent-todo-caption"><strong>{labels.name}</strong>{!!plan.items.length&&<span>{complete}/{plan.items.length}</span>}</div>
      {!plan.items.length?<p role="status">{label}</p>:<ol>
        {plan.items.map((row,index)=>{
          const state:Tone=plan.phase==='interrupted'&&row.state==='pending'?'interrupted':row.state
          return <li key={index} data-agent-row-state={state} aria-current={row.state==='active'?'step':undefined} title={row.title}>
            <HeaderMarquee text={row.title}/>
            <span className="agent-todo-state">{labels[state]}<Ring tone={state}/></span>
          </li>
        })}
      </ol>}
    </div>}
  </div>
}

export function AgentTodoCapsule({session,streaming}:{session:Session;streaming:boolean}){
  const enabled=useAgentPreferences(s=>s.enabled)
  const reply=session.messages.findLast(message=>message.role==='assistant')
  if(!enabled||!session.agentMode||reply?.role!=='assistant'||!reply.agentPlan){return null}
  const live=streaming&&(reply.status==='pending'||reply.status==='streaming')
  return <LiveTodo key={session.id+':'+reply.id} plan={reply.agentPlan} live={live}/>
}
