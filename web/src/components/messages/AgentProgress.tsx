import {useLayoutEffect,useRef} from 'react'
import {useAgentPreferences} from '../../services/chat/agentPreferences.js'
import type {AgentPlan} from '../../services/chat/agentPlan.js'
import {useChatStore} from '../../services/chat/store.js'
import {useSettings} from '../../services/settings.js'
import './agentProgress.css'

export function AgentProgress({plan,live=false}:{plan:AgentPlan;live?:boolean}){
  const locale=useSettings(s=>s.locale)
  const [planning,label,blocked,stopped]=locale==='en-US'?['Planning…','Tasks','Blocked','Interrupted']:
    locale==='zh-TW'?['正在規劃…','任務進度','受阻','已中斷']:['正在规划…','任务进度','受阻','已中断']
  const active=plan.items.find(t=>t.state==='active')
  const complete=plan.items.filter(t=>t.state==='done').length
  const pending=plan.items.filter(t=>t.state==='blocked').length
  const list=useRef<HTMLOListElement>(null)
  useLayoutEffect(()=>{
    const root=list.current
    const row=root?.querySelector<HTMLElement>('[data-task-state=active]')
    if(!live||!root||!row||!root.clientHeight)return
    // Keep the new active row in the Todo viewport only, without scrolling chat.
    const bounds=root.getBoundingClientRect(),item=row.getBoundingClientRect()
    if(item.bottom>bounds.bottom)root.scrollTop+=item.bottom-bounds.bottom
    else if(item.top<bounds.top)root.scrollTop+=item.top-bounds.top
  },[plan.version,live])
  if(!plan.items.length)return <div data-agent-progress={plan.phase} className="agent-progress" role="status">
    {plan.phase==='planning'?planning:stopped}
  </div>
  const target=locale==='en-US'?'Goal: ':locale==='zh-TW'?'目標：':'目标：'
  return <details data-agent-progress={plan.phase} className="agent-progress" open={live||undefined}>
    <summary aria-live="polite">{plan.phase==='planning'?planning:
      <>{label} · {complete}/{plan.items.length}{pending?' · '+blocked+' '+pending:''}
      {plan.phase==='interrupted'?' · '+stopped:''}{active?' · '+active.title:''}</>}</summary>
    {plan.items.length>0&&<ol ref={list}>{plan.items.map((row,i)=><li key={i} data-task-state={row.state}>
      <span>{({done:'✓',active:'◉',pending:'○',blocked:'!'})[row.state]}</span>
      <div>{row.title}<small>{row.note??target+row.accept}</small></div>
    </li>)}</ol>}
  </details>
}
export function AgentLockHint({id}:{id:string|null}){
  const enabled=useAgentPreferences(s=>s.enabled)
  const agent=useChatStore(s=>id?s.sessionCache[id]?.agentMode:false)
  const locale=useSettings(s=>s.locale)
  if(!agent||enabled){return null}
  return <p className="agent-locked">{locale==='en-US'?'Enable Agent in Conversation settings to continue.':
    locale==='zh-TW'?'請在設定 → 對話中啟用智能代理後繼續':'请在设置 → 对话中启用智能代理后继续'}</p>
}
