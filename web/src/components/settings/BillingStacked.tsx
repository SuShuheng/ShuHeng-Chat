import type {BillingCopy} from './BillingSettings.js'

export type StackPart = {model:string; amount:number|undefined; tokens:number|undefined; usd:number|undefined; calls:number}
export type StackDay = {day:string; parts:StackPart[]}
type Props = {
  days:StackDay[]; selectedDay:string; selectedModel:string; pagePartial:boolean; c:BillingCopy
  color:(model:string)=>string; modelName:(model:string)=>string
  amount:(v:number|undefined)=>string; tokens:(v:number|undefined)=>string; cost:(v:number|undefined)=>string
  count:(v:number)=>string; percent:(v:number)=>string
  choose:(day:string,model:string)=>void; viewRequests:(day:string,model:string)=>void
}

const COLORS=['#4c8df5','#ef963d','#42b9a7','#aa86ed','#f36e91','#65b9ed','#89bf48','#da71d3','#d4ad30','#8c9fdb','#ed8065','#59b7ce','#91a656']
export function billingPalette(models:string[]) {
  const used=new Set<number>()
  return new Map([...models].sort().map(model=>{
    let hash=2166136261
    for(const char of model)hash=Math.imul(hash^char.charCodeAt(0),16777619)
    const first=(hash>>>0)%(COLORS.length*2)
    let slot=first
    for(let attempts=0; used.has(slot)&&attempts<COLORS.length*2;attempts++)slot=(slot+1)%(COLORS.length*2)
    used.add(slot)
    const color=COLORS[slot%COLORS.length]
    return [model,slot<COLORS.length?color:'color-mix(in srgb, '+color+' 67%, currentColor)']
  }))
}

export function BillingStacked({days,selectedDay,selectedModel,pagePartial,c,color,modelName,amount,tokens,cost,count,percent,choose,viewRequests}:Props) {
  const W=640,H=180,top=19,bottom=154,left=26,right=614
  const columnDays=days.map(entry=>{
    const total=entry.parts.reduce((sum,p)=>sum+(p.amount??0),0)
    return {...entry,total,missing:entry.parts.some(p=>p.amount===undefined)}
  })
  const max=Math.max(0,...columnDays.map(entry=>entry.total))
  const plotMax=max||1
  const step=(right-left)/Math.max(columnDays.length-1,1)
  const x=(i:number)=>columnDays.length===1?(left+right)/2:left+step*i
  const width=Math.min(42,step*.6)
  // Default to a useful day, without applying an implicit filter to the ledger.
  const day=columnDays.find(entry=>entry.day===selectedDay)??columnDays.at(-1)
  const active=selectedDay===day?.day?day?.parts.find(part=>part.model===selectedModel):undefined
  return <div className="bill-stack" role="group" aria-label={c.stack}>
    <div className="bill-trend-info">
      <span>{columnDays.at(0)?.day}{columnDays.length>1?' → '+columnDays.at(-1)?.day:''}</span>
      <strong>{columnDays.some(entry=>entry.parts.some(p=>p.amount!==undefined))?c.peak+' '+amount(max):c.unknown}</strong>
    </div>
    <div className="bill-trend-scroll">
      <div className="bill-trend-canvas" style={{minInlineSize:(columnDays.length*44)+'px'}}>
        <div className="bill-trend-plot">
          <svg viewBox={'0 0 '+W+' '+H} preserveAspectRatio="none" role="group" aria-label={c.stack}>
            {[top,(top+bottom)/2,bottom].map(y=><line key={y} className="bill-gridline" x1={left} x2={right} y1={y} y2={y}/>)}
            {columnDays.map((entry,index)=>{
              let sum=0
              return <g key={entry.day}>
                {entry.parts.map(part=>{
                  if(part.amount===undefined||part.amount<=0)return null
                  const h=part.amount/plotMax*(bottom-top)
                  sum+=h
                  return <rect key={part.model} className="bill-stack-segment" data-model={part.model}
                    x={x(index)-width/2} y={bottom-sum} width={width} height={h}
                    fill={color(part.model)} strokeWidth={0} role="button" tabIndex={0} focusable="true"
                    aria-label={entry.day+' · '+modelName(part.model)+' · '+amount(part.amount)}
                    aria-pressed={selectedDay===entry.day&&selectedModel===part.model}
                    onClick={()=>choose(entry.day,part.model)}
                    onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();choose(entry.day,part.model)}}}>
                    <title>{entry.day} · {modelName(part.model)} · {amount(part.amount)}</title>
                  </rect>
                })}
              </g>
            })}
          </svg>
        </div>
        <div className="bill-stack-axis">
          {columnDays.map((entry,index)=><button key={entry.day} type="button" aria-pressed={entry.day===selectedDay}
            aria-label={c.focusDay+' '+entry.day+(entry.missing?' · '+c.incompleteDay:'')}
            style={{left:(100*x(index)/W)+'%'}} onClick={()=>choose(entry.day,'')}>{entry.day.slice(5)}{entry.missing?'*':''}</button>)}
        </div>
      </div>
    </div>
    {day&&<div className="bill-stack-day">
      <header><strong>{day.day}</strong><span>{c.stackDayCaption}</span></header>
      {(day.missing||pagePartial)&&<p className="bill-note">{c.stackScope}</p>}
      <div className="bill-stack-legend">
        {day.parts.map(part=><button type="button" key={part.model}
          aria-pressed={active?.model===part.model} onClick={()=>choose(day.day,part.model)}>
          <i aria-hidden="true" style={{background:color(part.model)}}/><span>{modelName(part.model)}</span><b>{amount(part.amount)}</b>
        </button>)}
      </div>
      {active&&<section className="bill-segment-detail" aria-live="polite" aria-label={c.segmentDetails}>
        <strong>{modelName(active.model)}</strong>
        <dl className="bill-metrics">
          <div><dt>{c.totalTokens}</dt><dd>{tokens(active.tokens)}</dd></div>
          <div><dt>{c.metrics.costUsd}</dt><dd>{cost(active.usd)}</dd></div>
          <div><dt>{c.apiCalls}</dt><dd>{count(active.calls)}</dd></div>
          <div><dt>{c.stackShare}</dt><dd>{active.amount!==undefined&&day.total>0?percent(active.amount/day.total):c.unknown}</dd></div>
        </dl>
        <button type="button" className="bill-link" onClick={()=>viewRequests(day.day,active.model)}>{c.records} ›</button>
      </section>}
    </div>}
  </div>
}
