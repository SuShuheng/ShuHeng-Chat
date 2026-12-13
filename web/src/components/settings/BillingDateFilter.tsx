import {createPortal} from 'react-dom'
import {useLayoutEffect, useEffect, useId, useRef, useState} from 'react'
import {billingDateRange,type BillingPeriod} from '../../services/models/billingFields.js'
import type {BillingCopy} from './BillingSettings.js'

const monthOf=(value:string)=>value ? value.slice(0,7) : new Date(Date.now()-new Date().getTimezoneOffset()*60_000).toISOString().slice(0,7)
const dayKey=(year:number,month:number,day:number)=>new Date(Date.UTC(year,month,day)).toISOString().slice(0,10)
export function BillingGlyph({name}:{name:'calendar'|'refresh'|'arrow'|'wallet'|'tokens'|'activity'|'chevron'|'line'|'bars'}) {
  const paths={
    calendar:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4m-8 8h2m4 0h2"/></>,
    refresh:<><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/></>,
    arrow:<path d="M4 12h15m-6-6 6 6-6 6"/>,
    wallet:<><path d="M20 8H5a2 2 0 0 1 0-4h12v4M3 6v12a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2V8"/><path d="M20 12h-5a2 2 0 0 0 0 4h5"/></>,
    tokens:<><path d="m12 3 9 5-9 5-9-5 9-5Zm9 9-9 5-9-5m18 5-9 5-9-5"/></>,
    activity:<path d="M2 12h5l3-7 4 14 3-7h5"/>,
    chevron:<path d="m6 9 6 6 6-6"/>,
    line:<path d="m3 17 6-6 4 3 7-8"/>,
    bars:<path d="M5 20v-7m7 7V4m7 16v-11"/>,
  }
  return <svg className="bill-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

export function BillingDateFilter({c,locale,period,busy,onChange}:{c:BillingCopy;locale:string;period:BillingPeriod;busy:boolean;onChange:(period:BillingPeriod)=>void}) {
  const [start='',end=''] = period.includes('..') ? period.split('..') : []
  const [from,setFrom]=useState(start),[to,setTo]=useState(end)
  const [month,setMonth]=useState(()=>monthOf(start)),[open,setOpen]=useState(false)
  const [selectEnd,setSelectEnd]=useState(false)
  const [keyboardDay,setKeyboardDay]=useState('')
  const calendar=useRef<HTMLDivElement>(null)
  const pendingFocus=useRef('')
  const trigger=useRef<HTMLButtonElement>(null)
  const panel=useId()
  const overlay=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const node=overlay.current, anchor=trigger.current
    if(!open||!node||!anchor)return
    const viewport=window.visualViewport
    const align=()=>{
      const box=anchor.getBoundingClientRect()
      const left=(viewport?.offsetLeft??0)+10, top=(viewport?.offsetTop??0)+10
      const w=(viewport?.width??window.innerWidth)-20
      const h=(viewport?.height??window.innerHeight)-20
      const width=Math.min(380,w)
      const below=box.bottom+8
      const room=top+h-below
      const y=room>=Math.min(320,h)?below:top
      Object.assign(node.style,{
        width:width+'px',left:Math.min(left+w-width,Math.max(left,(box.left+box.right-width)/2))+'px',
        top:y+'px',maxHeight:Math.max(0,top+h-y)+'px',
      })
    }
    const back=(event:Event)=>{
      event.preventDefault()
      setOpen(false)
    }
    align()
    node.showModal()
    window.addEventListener('resize',align)
    viewport?.addEventListener('resize',align)
    viewport?.addEventListener('scroll',align)
    document.addEventListener('seekdeck:android-back',back,true)
    return ()=>{
      window.removeEventListener('resize',align)
      viewport?.removeEventListener('resize',align)
      viewport?.removeEventListener('scroll',align)
      document.removeEventListener('seekdeck:android-back',back,true)
      node.close()
      anchor.focus({preventScroll:true})
    }
  },[open])
  useEffect(()=>{setFrom(start);setTo(end);setSelectEnd(false)},[start,end])
  const next=billingDateRange(from,to)
  const [yr,mo]=month.split('-').map(Number)
  const weekStart=locale==='zh-CN'?1:0
  const weekday=(new Date(Date.UTC(yr,mo-1,1)).getUTCDay()+7-weekStart)%7
  const count=new Date(Date.UTC(yr,mo,0)).getUTCDate()
  const label=new Intl.DateTimeFormat(locale,{month:'long',year:'numeric',timeZone:'UTC',calendar:'gregory'})
  const dateLabel=new Intl.DateTimeFormat(locale,{month:'long',day:'numeric',year:'numeric',timeZone:'UTC',calendar:'gregory'})
  const weekdayLabel=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'})
  const focusedDay=keyboardDay.startsWith(month+'-')?keyboardDay:
    from.startsWith(month+'-')?from:month+'-01'
  useEffect(()=>{
    if(!pendingFocus.current)return
    calendar.current?.querySelector<HTMLButtonElement>('[data-date="'+pendingFocus.current+'"]')?.focus()
    pendingFocus.current=''
  },[focusedDay,month])
  const pageMonth=(delta:number)=>{
    setMonth(dayKey(yr,mo-1+delta,1).slice(0,7));setKeyboardDay('')
  }
  const toggle=()=>{
    if(open){setOpen(false);return}
    setFrom(start);setTo(end);setMonth(monthOf(start));setSelectEnd(false);setKeyboardDay('');setOpen(true)
  }
  const finish=(value:BillingPeriod)=>{
    setOpen(false)
    trigger.current?.focus()
    if(value!==period)onChange(value)
  }
  const pick=(day:string)=>{
    if(!selectEnd||!from){setFrom(day);setTo('');setSelectEnd(true)}
    else {setFrom(day<from?day:from);setTo(day<from?from:day);setSelectEnd(false)}
  }
  return <div className="bill-date-control" onKeyDown={event=>{
    if(open&&event.key==='Escape'){event.stopPropagation();event.preventDefault();setOpen(false);trigger.current?.focus()}
  }}>
    <button className="bill-filter-trigger" type="button" ref={trigger} aria-label={c.range} aria-expanded={open} aria-haspopup="dialog" aria-controls={open?panel:undefined} onClick={toggle}>
      <BillingGlyph name="calendar"/><span><small>{c.range}</small><strong>{start&&end?`${start} → ${end}`:c.allDates}</strong></span><BillingGlyph name="chevron"/>
    </button>
    {open&&createPortal(<dialog ref={overlay} id={panel} aria-label={c.range}
      className="billing-settings bill-popover" onCancel={event=>{event.preventDefault();setOpen(false)}}
      onClick={event=>{if(event.target===event.currentTarget)setOpen(false)}}>
      <form className="bill-range bill-date-range"
      onSubmit={event=>{event.preventDefault();if(next&&!busy)finish(next)}}>
      <div className="bill-date-month">
        <button type="button" aria-label={c.previousMonth} disabled={busy||month==='2000-01'} onClick={()=>pageMonth(-1)}>‹</button>
        <strong aria-live="polite">{label.format(new Date(Date.UTC(yr,mo-1,1)))}</strong>
        <button type="button" aria-label={c.nextMonth} disabled={busy||month==='9999-12'} onClick={()=>pageMonth(1)}>›</button>
      </div>
      <div className="bill-date-grid" ref={calendar} role="group" aria-label={c.range}>
        {Array.from({length:7},(_,i)=><span key={'day'+i} aria-hidden="true">{weekdayLabel.format(new Date(Date.UTC(2026,0,4+weekStart+i)))}</span>)}
        {Array.from({length:weekday},(_,i)=><span key={'blank'+i} aria-hidden="true"/>)}
        {Array.from({length:count},(_,i)=>{
          const day=dayKey(yr,mo-1,i+1)
          return <button key={day} type="button" disabled={busy} aria-label={dateLabel.format(new Date(day))}
            tabIndex={day===focusedDay?0:-1} data-date={day} onFocus={()=>setKeyboardDay(day)}
            onKeyDown={event=>{
              const offsets:Partial<Record<string,number>>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}
              const delta=offsets[event.key]
              if(delta===undefined)return
              event.preventDefault()
              const target=dayKey(yr,mo-1,i+1+delta)
              if(target.length!==10||target<'2000-01-01'||target>'9999-12-31')return
              pendingFocus.current=target;setMonth(target.slice(0,7));setKeyboardDay(target)
            }}
            aria-pressed={day===from||day===to} data-between={from&&to&&day>from&&day<to?true:undefined} onClick={()=>pick(day)}>{i+1}</button>
        })}
      </div>
      <div className="bill-date-fields">
        <label>{c.startDate}<input type="date" min="2000-01-01" value={from} disabled={busy} onChange={event=>{setFrom(event.target.value);setSelectEnd(true)}}/></label>
        <label>{c.endDate}<input type="date" min="2000-01-01" value={to} disabled={busy} onChange={event=>{setTo(event.target.value);setSelectEnd(false)}}/></label>
      </div>
      {from&&to&&!next&&<p role="status" className="bill-note">{c.invalidDates}</p>}
      <div className="bill-date-actions">
        <button type="button" disabled={busy} onClick={()=>finish('all')}>{c.allDates}</button>
        <button type="submit" disabled={busy||!next}>{c.applyRange}</button>
      </div>
    </form></dialog>,document.body)}
  </div>
}
