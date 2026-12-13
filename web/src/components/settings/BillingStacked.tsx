import {useState,type ReactNode} from 'react'
import {groupBillingRows, knownCost, type BillingRow} from '../../services/models/magpieBilling.js'
import {summarizeMagpieTokens} from '../../services/models/billingFields.js'
import {BillingAxis, billingScale} from './BillingCharts.js'
import type {BillingCopy} from './BillingSettings.js'

type Props = {
  children:ReactNode; rows:BillingRow[]; pagePartial:boolean; c:BillingCopy; color:(model:string)=>string; modelName:(model:string)=>string
  axisValue:(v:number)=>string; amount:(v:number|undefined)=>string; tokens:(v:number|undefined)=>string; cost:(v:number|undefined)=>string
  count:(v:number)=>string; percent:(v:number)=>string; value:(items:BillingRow[])=>number|undefined
  viewRequests:(items:BillingRow[],label:string)=>void
}

const COLORS=['#4d89fa','#fb9343','#1cb8a0','#8b6bef','#e4688d','#35b3dd','#86a441','#c260af','#bd8f31','#8096d5','#d77459','#13a4b6','#679674']
export function billingPalette(models:string[]) {
  const used=new Set<number>()
  return new Map([...models].sort().map(model=>{
    let hash=2166136261
    for(const char of model)hash=Math.imul(hash^char.charCodeAt(0),16777619)
    const first=(hash>>>0)%4
    let slot=first
    for(let attempts=0; used.has(slot)&&attempts<COLORS.length*2;attempts++)slot=(slot+1)%(COLORS.length*2)
    used.add(slot)
    const color=COLORS[slot%COLORS.length]
    return [model,slot<COLORS.length?color:'color-mix(in srgb, '+color+' 67%, currentColor)']
  }))
}

// Group calendar dates without reinterpreting them in the browser’s timezone.
function monday(day:string) {
  const date=new Date(day)
  date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7)
  return date.toISOString().slice(0,10)
}

export function BillingStacked({children,rows,pagePartial,c,color,modelName,axisValue,amount,tokens,cost,count,percent,value,viewRequests}:Props) {
  const [kind,setKind]=useState(()=>rows.every(r=>r.day===rows[0].day)?0:1)
  const [offset,setOffset]=useState(0)
  const [selection,setSelection]=useState({key:'',model:''})
  const track=kind===0
  const split=(items:BillingRow[])=>[...groupBillingRows(items,r=>r.model)].sort(([a],[b])=>a.localeCompare(b))
    .map(([model,items])=>({model,items,amount:value(items),partial:items.some(item=>value([item])===undefined)}))
  const groups:[string,BillingRow[]][]=track?rows.map((r,i)=>['#'+(i+1),[r]]):
    [...groupBillingRows(rows,r=>kind===3?r.day.slice(0,7):kind===2?monday(r.day):r.day)].sort(([a],[b])=>a.localeCompare(b))
  // Limit focusable controls and plot width, but compute shares for the full selection.
  const size=24
  const start=offset<groups.length?offset:0
  const bars=groups.slice(start,start+size).map(([key,items])=>{
    const parts=split(items)
    const total=parts.reduce((sum,p)=>sum+(p.amount??0),0)
    const title=track?key+' · '+items[0].day:kind===2?c.from+' '+key:key
    return {key,parts,total,title,missing:parts.some(p=>p.partial)}
  })
  const selected=bars.find(b=>b.key===selection.key)
  const active=selected?.parts.find(p=>p.model===selection.model)
  const legend=split(rows).sort((a,b)=>(b.amount??-1)-(a.amount??-1))
  const full=legend.reduce((sum,p)=>sum+(p.amount??0),0)
  const partial=pagePartial||rows.some(r=>value([r])===undefined)
  const choose=(key:string,model:string)=>setSelection(selection.key===key&&selection.model===model?{key:'',model:''}:{key,model})
  const peak=Math.max(0,...bars.map(entry=>entry.total))
  const scale=billingScale(peak)
  const visibleModels=new Set(bars.flatMap(b=>b.parts.map(p=>p.model)))
  const lanes=legend.filter(p=>visibleModels.has(p.model))
  const lane=new Map(lanes.map((p,i)=>[p.model,i]))
  const step=track?17:37
  const cols=bars.length
  const plotHeight=track?Math.max(124,lanes.length*36):164
  const trackItemHeight=26
  const label=(part:typeof legend[number],title:string)=>title+' · '+modelName(part.model)+' · '+amount(part.amount)+(part.partial?' · '+c.incompleteDay:'')
  return <div className="bill-stack" role="group" aria-label={c.stack}>
    <div className="bill-chart-head">
    <h2>{c.modelUsage}</h2>
    <div className="bill-chart-style" role="group" aria-label={c.granularity}>
      {c.granular.map((name,index)=><button type="button" key={index} aria-pressed={kind===index}
        onClick={()=>{setKind(index);setOffset(0);setSelection({key:'',model:''})}}>{name}</button>)}
    </div>
    </div>
    {children}
    <div className="bill-trend-info">
      <span>{track?c.order:bars.at(0)?.title+(bars.length>1?' → '+bars.at(-1)?.key:'')}</span>
      {!track&&<strong>{bars.some(entry=>entry.parts.some(p=>p.amount!==undefined))?c.peak+' '+amount(peak):c.unknown}</strong>}
    </div>
    <div className="bill-chart-frame">
      {!track&&<BillingAxis max={scale} format={axisValue} top={7} bottom={100}/>}
      <div className="bill-trend-scroll" key={kind}>
        <div className="bill-columns" style={{minInlineSize:step*cols+'px',height:plotHeight}}>
          {track?<div className="bill-lanes" aria-hidden="true">{lanes.map(p=><i key={p.model}/>)}</div>:
            [7,53.5,100].map(y=><i key={y} className="bill-rule" style={{top:y+'%'}}/>)}
          {bars.map(bar=>{
            let sum=0
            return <div key={bar.key} className="bill-col" data-selected={selected===bar||undefined}>
              {bar.parts.map(part=>{
                if(!track&&(part.amount===undefined||part.amount<=0))return null
                const h=track?trackItemHeight:93*(part.amount??0)/(scale||1)
                const bottom=track?(plotHeight*((lane.get(part.model)??0)+.5)/lanes.length-trackItemHeight/2)+'px':sum+'%'
                sum+=h
                return <button type="button" className="bill-stack-segment" tabIndex={bar.parts.length>12?-1:0} key={part.model} data-model={part.model} data-partial={part.partial||undefined}
                  data-track={track||undefined} aria-label={label(part,bar.title)} aria-pressed={selected===bar&&active===part}
                  style={{color:color(part.model),bottom,height:track?h:h+'%'}}
                  onClick={()=>choose(bar.key,part.model)}/>
              })}
            </div>
          })}
        </div>
        <div className="bill-stack-axis" style={{minInlineSize:step*cols+'px'}}>
          {bars.map((bar,i)=><button key={bar.key} type="button" aria-pressed={selected===bar}
            aria-label={c.focusDay+' '+bar.title+(bar.missing?' · '+c.incompleteDay:'')}
            onClick={()=>choose(bar.key,track?bar.parts[0].model:'')}>
            {track?(i%3===0?bar.key:''):kind===3?bar.key.slice(2):bar.key.slice(5)}{bar.missing&&!track?'*':''}</button>)}
        </div>
      </div>
    </div>

    {groups.length>size&&<div className="bill-pager" role="group" aria-label={c.stack+' · '+c.pages}>
      <button type="button" disabled={!start} onClick={()=>setOffset(start-size)}>{c.previous}</button>
      <span aria-live="polite">{start+1}–{Math.min(start+size,groups.length)} / {groups.length}</span>
      <button type="button" disabled={start+size>=groups.length} onClick={()=>setOffset(start+size)}>{c.next}</button>
    </div>}
    {selected&&<div className="bill-stack-day">
      <header><strong>{selected.title}</strong>
        <button type="button" className="bill-dismiss" aria-label={c.clear+' · '+c.segmentDetails} onClick={()=>setSelection({key:'',model:''})}>×</button>
      </header>
      {!active?<div className="bill-stack-legend">
        {selected.parts.map(part=><button type="button" key={part.model} onClick={()=>choose(selected.key,part.model)}>
          <i aria-hidden="true" style={{background:color(part.model)}}/><span>{modelName(part.model)}</span><b>{amount(part.amount)}{part.partial?'*':''}</b>
        </button>)}
      </div>:<section className="bill-segment-detail" aria-live="polite" aria-label={c.segmentDetails}>
        <strong><i className="bill-dot" style={{background:color(active.model)}}/>{modelName(active.model)}</strong>
        {(pagePartial||active.items.some(item=>item.costUsd===undefined||summarizeMagpieTokens([item]).count===0))&&<p className="bill-note">{c.incompleteDay} · {c.stackScope}</p>}
        <dl className="bill-metrics">
          <div><dt>{c.totalTokens}</dt><dd>{tokens(summarizeMagpieTokens(active.items).value)}</dd></div>
          <div><dt>{c.metrics.costUsd}</dt><dd>{cost(knownCost(active.items).value)}</dd></div>
          <div><dt>{c.apiCalls}</dt><dd>{count(active.items.length)}</dd></div>
          <div><dt>{c.stackShare}</dt><dd>{active.amount!==undefined&&selected.total>0?percent(active.amount/selected.total):c.unknown}</dd></div>
        </dl>
        <button type="button" className="bill-link" onClick={()=>viewRequests(active.items,selected.title+' · '+modelName(active.model))}>{c.records} ›</button>
      </section>}
    </div>}
    <div className="bill-composition" aria-label={c.modelMix}>
      {full>0&&<div className="bill-strip" aria-hidden="true">{legend.map(p=>p.amount!==undefined&&p.amount>0&&
        <i key={p.model} style={{background:color(p.model),flex:p.amount/full}}/>)}</div>}
      <div className="bill-shares">
        {legend.map(p=><button type="button" key={p.model} onClick={()=>viewRequests(p.items,modelName(p.model))}>
          <span><i className="bill-dot" style={{background:color(p.model)}}/>{modelName(p.model)}</span>
          <b>{amount(p.amount)}{p.partial?'*':''}</b><small>{p.amount!==undefined&&full>0?percent(p.amount/full):'—'}</small>
        </button>)}
      </div>
    </div>
    {partial&&<p className="bill-note">{c.stackScope}</p>}
  </div>
}
