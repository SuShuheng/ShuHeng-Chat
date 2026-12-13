import {useEffect, useRef, useState, type ReactNode} from 'react'
import {billingInPeriod,billingModel, billingMetricKeys, magpieTotalTokens, summarizeMagpieTokens, type BillingMetrics, type BillingPeriod} from '../../services/models/billingFields.js'
import {aggregateBilling, emptyBillingPeriod, groupBillingRows, knownCost, type BillingPage} from '../../services/models/magpieBilling.js'
import {useBillingAssistance} from '../../services/chat/titleBilling.js'
import {BillingGlyph} from './BillingDateFilter.js'
import {BillingBars, BillingTrend} from './BillingCharts.js'
import {BillingStacked,billingPalette} from './BillingStacked.js'
import type {BillingCopy} from './BillingSettings.js'

type Measure = 'calls' | 'total' | 'costUsd' | 'input' | 'output'
type Props = {
  c:BillingCopy; locale:string; period:BillingPeriod; page:BillingPage; dateFilter:ReactNode
  busy:boolean; homeError:string; onClose:()=>void
  cost:(n:number|undefined)=>string; quotaValue:(n:number|undefined,unit?:'USD'|'tokens')=>string
  quotaReset:(value:number|undefined)=>string
}

// Bundled React HTML, no markdown/rendered model output, innerHTML, frames, remote fonts or chart fetches.
export function BillingReport({c,locale,period,page,dateFilter,busy,homeError,onClose,cost,quotaValue,quotaReset}:Props) {
  const dialog=useRef<HTMLDialogElement>(null)
  const closeRef=useRef(onClose)
  closeRef.current=onClose
  const closeButton=useRef<HTMLButtonElement>(null)
  const rowsTop=useRef<HTMLElement>(null)
  const [model,setModel]=useState('')
  const [day,setDay]=useState('')
  const [measure,setMeasure]=useState<Measure>('total')
  const [trendStyle,setTrendStyle]=useState<'line'|'bars'>('bars')
  const [segment,setSegment]=useState('')
  const [requestPage,setRequestPage]=useState(0)
  const [modelPage,setModelPage]=useState(0)
  const [assistPage,setAssistPage]=useState(0)
  const assistance=useBillingAssistance(s=>s.entries).filter(row=>billingInPeriod(row.day,period))
  useEffect(()=>{
    const element=dialog.current
    if (!element) return
    element.showModal()
    closeButton.current?.focus({preventScroll:true})
    const back=(event:Event)=>{
      event.preventDefault()
      closeRef.current()
    }
    document.addEventListener('seekdeck:android-back',back)
    return ()=>{
      document.removeEventListener('seekdeck:android-back',back)
      element.close()
    }
  },[])
  useEffect(()=>{setDay('');setModel('');setSegment('');setRequestPage(0);setModelPage(0);setAssistPage(0)},[period])
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:4})
  const percent=new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:1})
  const fmt=(key:Measure|keyof BillingMetrics,n:number|undefined)=>key==='costUsd'?cost(n):n===undefined?c.unknown:number.format(n)
  const withTokenUnit=(n:number|undefined)=>n===undefined?c.unknown:number.format(n)+' '+c.tokens
  const modelName=(name:string)=>name==='[unknown]'?c.unknown:name
  const modelRows=model?page.rows.filter(row=>row.model===model):page.rows
  const relevant=day?page.rows.filter(row=>row.day===day):page.rows
  const rows=(model?relevant.filter(row=>row.model===model):relevant).slice().sort((a,b)=>b.day.localeCompare(a.day))
  const choices=[...new Set(page.rows.map(row=>row.model))].sort()
  const hasPartial=busy||page.hasMore||page.dropped
  const chooseModel=(value:string)=>{setModel(value);setSegment('');setRequestPage(0)}
  const days=[...groupBillingRows(modelRows,row=>row.day)].sort(([a],[b])=>a.localeCompare(b))
  const models=[...groupBillingRows(relevant,row=>row.model)].map(([key,items])=>({key,items,cost:knownCost(items)}))
    .sort((a,b)=>(b.cost.value??-1)-(a.cost.value??-1)||a.key.localeCompare(b.key))
  const reportValue=(items:typeof rows)=>{
    if(measure==='calls')return items.length
    const sums=aggregateBilling(items)
    return measure==='total'?magpieTotalTokens(sums):sums[measure]
  }
  const compact=new Intl.NumberFormat(locale,{notation:"compact",maximumFractionDigits:1})
  const axisValue=(value:number)=>measure==="costUsd"?cost(value):compact.format(value)
  const metricLabel=measure==='calls'?c.apiCalls:measure==='total'?c.totalTokens:c.metrics[measure]
  const stackDays=days.map(([day,items])=>({day,
    parts:[...groupBillingRows(items,row=>row.model)].sort(([a],[b])=>a.localeCompare(b)).map(([model,part])=>{
      const sums=aggregateBilling(part)
      return {model,amount:reportValue(part),tokens:magpieTotalTokens(sums),usd:sums.costUsd,calls:part.length}
    }),
  }))
  const palette=billingPalette(choices)
  const graph=days.map(([label,items])=>({label,count:items.length,amount:reportValue(items)}))
  const modelBars=models.map(entry=>({label:entry.key,count:entry.items.length,amount:reportValue(entry.items)}))
    .sort((a,b)=>(b.amount??-1)-(a.amount??-1)||a.label.localeCompare(b.label))
    .slice(0,6)
  const chooseDay=(value:string)=>{setDay(value===day?'':value);setSegment('');setRequestPage(0);setModelPage(0)}
  const chooseSegment=(value:string,model:string)=>{setDay(value);setSegment(model);setRequestPage(0);setModelPage(0)}
  const segmentRequests=(value:string,model:string)=>{
    chooseSegment(value,model)
    setModel(model)
    rowsTop.current?.focus({preventScroll:true})
    rowsTop.current?.scrollIntoView({block:'start'})
  }
  const ownSummary=page.summary
  const isEmpty=!busy&&emptyBillingPeriod(page)
  const totals=ownSummary ? {value:ownSummary.costUsd,count:ownSummary.unpriced===undefined?undefined:ownSummary.calls-ownSummary.unpriced} : isEmpty ? {value:0,count:0} : knownCost(rows)
  const tokens=ownSummary ? {value:magpieTotalTokens(ownSummary),count:0} : isEmpty ? {value:0,count:0} : summarizeMagpieTokens(rows)
  const calls=ownSummary?.calls??rows.length
  const currentRequestPage=Math.min(requestPage,Math.max(0,Math.ceil(rows.length/20)-1))
  const currentModelPage=Math.min(modelPage,Math.max(0,Math.ceil(models.length/10)-1))
  const currentAssistPage=Math.min(assistPage,Math.max(0,Math.ceil(assistance.length/10)-1))
  const details=(m:BillingMetrics)=><dl className="bill-metrics">{billingMetricKeys.map(k=>
    <div key={k}><dt>{k==='input'?c.uncachedInput:c.metrics[k]}</dt><dd>{fmt(k,m[k])}</dd></div>)}
    <div><dt>{c.totalTokens}</dt><dd>{fmt('total',magpieTotalTokens(m))}</dd></div></dl>
  const pager=(scope:string,index:number,total:number,n:number,set:(i:number)=>void)=>total>n &&
    <div className="bill-pager" role="group" aria-label={scope+' · '+c.pages}>
      <button type="button" disabled={index===0} onClick={()=>set(index-1)}>{c.previous}</button>
      <span aria-live="polite">{c.page.replace('{n}',number.format(index+1))}</span>
      <button type="button" disabled={(index+1)*n>=total} onClick={()=>set(index+1)}>{c.next}</button>
    </div>
  return <dialog className="bill-report" ref={dialog} aria-labelledby="bill-report-title"
    onCancel={event=>{event.preventDefault();onClose()}}
    onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose()}}}>
    <header className="bill-report-header">
      <div className="bill-container bill-header-inner">
        <button ref={closeButton} type="button" className="bill-back" onClick={onClose}><span aria-hidden="true">‹</span> {c.close}</button>
        <strong id="bill-report-title">{c.detail}</strong><span className="bill-local" title={c.onDevice}>Magpie</span>
      </div>
    </header>
    <div className="bill-report-scroll">
      <main className="bill-container bill-content">
        {dateFilter}
        {(busy||homeError)&&<p role="status" className="bill-note">{busy?c.loading:page.status==='available'?c.keepPage:homeError}</p>}
        {page.status!=='available'?(!busy&&!homeError&&<p className="bill-note" role="status">{c.unavailable}</p>):<>
        <section className="bill-hero">
          <p className="bill-kicker">MAGPIE / {period.includes('..')?period.replace('..',' → '):c.allDates}</p>
          <div className="bill-kpis">
            <div><span className="bill-card-label"><BillingGlyph name="wallet"/>{c.known}</span><strong>{cost(totals.value)}</strong>
              {totals.count!==undefined&&totals.count<calls&&<small>{c.priced.replace('{n}',number.format(totals.count))}</small>}</div>
            <div><span className="bill-card-label"><BillingGlyph name="tokens"/>{c.totalTokens}</span><strong>{fmt('total',tokens.value)}</strong>
              {!ownSummary&&tokens.count<calls&&<small>{c.tokenCoverage.replace('{n}',number.format(tokens.count)).replace('{total}',number.format(rows.length))}</small>}</div>
            <div><span className="bill-card-label"><BillingGlyph name="activity"/>{c.apiCalls}</span><strong>{number.format(calls)}</strong></div>
          </div>
          <p>{ownSummary?c.keySummary:<>{model||day?c.filteredCount.replace('{n}',number.format(rows.length))+' · ':''}{c.count.replace('{n}',number.format(page.rows.length))}{page.total!==undefined && hasPartial?' / '+number.format(page.total):''}{hasPartial?' · '+c.partial:''}{page.hasMore?' '+c.narrowRange:''}</>}</p>
          <p>{c.onDevice}</p>
        </section>
        {ownSummary?<section className="bill-panel" aria-label={c.keySummary}>
          <h2>{c.keySummary}</h2>
          <p>{c.summaryOnly}</p>
          {details(ownSummary)}
        </section>:<>
        <div className="bill-controls">
          <label>{c.modelFilter}<select value={model} onChange={e=>chooseModel(e.target.value)}>
            <option value="">{c.allModels}</option>
            {model && !choices.includes(model) && <option value={model}>{modelName(model)}</option>}
            {choices.map(name=><option key={name} value={name}>{modelName(name)}</option>)}
          </select></label>
          {(model||day)&&<button type="button" onClick={()=>{setDay('');chooseModel('')}}>{c.clear}</button>}
          {day&&<span className="bill-chip">{day}</span>}
        </div>
        <div className="bill-panels">
          <section className="bill-panel">
            <div className="bill-section-head"><h2>{c.byDay}</h2><select aria-label={c.byDay} value={measure} onChange={e=>setMeasure(e.target.value as typeof measure)}>
              <option value="costUsd">{c.metrics.costUsd}</option><option value="total">{c.totalTokens}</option>
              <option value="calls">{c.apiCalls}</option><option value="input">{c.uncachedInput}</option><option value="output">{c.metrics.output}</option>
            </select></div>
            <div className="bill-chart-style" role="group" aria-label={c.chartStyle}>
              <button type="button" aria-pressed={trendStyle==='line'} onClick={()=>setTrendStyle('line')}><BillingGlyph name="line"/>{c.lineChart}</button>
              <button type="button" aria-pressed={trendStyle==='bars'} onClick={()=>setTrendStyle('bars')}><BillingGlyph name="bars"/>{c.barChart}</button>
            </div>
            {!graph.length?<p className="bill-note">{c.noMatches}</p>:trendStyle==='bars'?
              <BillingStacked days={stackDays} selectedDay={day} selectedModel={segment} pagePartial={hasPartial} c={c}
                color={name=>palette.get(name)??'#4c8df5'} modelName={modelName}
                axisValue={axisValue} amount={value=>fmt(measure,value)} tokens={withTokenUnit} cost={cost} count={value=>number.format(value)}
                percent={value=>percent.format(value)} choose={chooseSegment} viewRequests={segmentRequests}/>:
              <BillingTrend axisValue={axisValue} points={graph} selected={day} format={value=>fmt(measure,value)}
                onSelect={chooseDay} chartLabel={c.byDay} filterLabel={c.focusDay} peakLabel={c.peak}/>}
          </section>
          <section className="bill-panel">
            <div className="bill-section-head"><h2>{c.modelRanking}</h2><span className="bill-chip">{metricLabel}</span></div>
            {!modelBars.length?<p className="bill-note">{c.noMatches}</p>:
              <BillingBars entries={modelBars} selected={model} format={value=>fmt(measure,value)}
                onSelect={chooseModel} name={modelName} color={name=>palette.get(name)??'#4c8df5'}/>}
            {measure==='total'&&<p className="bill-note">{c.tokenNote}</p>}
            {models.length>6&&<p className="bill-note">{c.topModels}</p>}
          </section>
        </div>
        <section className="bill-panel">
            <h2>{c.quota}</h2>
            {!page.quotas.length && <p className="bill-note">{c.unknown}</p>}
            {page.quotas.map((q,index)=><div className="bill-quota-row" key={index}>
              <b>{c.quotaLabels[q.label]} · {c.remaining} {quotaValue(q.remaining,q.unit)}</b>
              {q.usedPercent!==undefined&&q.usedPercent<=100&&<progress value={q.usedPercent} max={100} aria-label={c.used}/>}
              <span>{c.limit} {quotaValue(q.limit,q.unit)} {q.usedPercent!==undefined?' · '+c.used+' '+percent.format(q.usedPercent/100):''}</span>
              <span>{c.reset} {quotaReset(q.resetAt)}</span>
            </div>)}
        </section>
        <section className="bill-panel">
          <h2>{c.byModel}</h2>
          {!models.length&&<p className="bill-note">{c.noMatches}</p>}
          {models.slice(currentModelPage*10,currentModelPage*10+10).map(entry=><details key={entry.key} className="bill-row">
            <summary><strong>{modelName(entry.key)}</strong><span>{number.format(entry.items.length)} · {c.calls} · {withTokenUnit(magpieTotalTokens(aggregateBilling(entry.items)))}</span><b>{cost(entry.cost.value)}</b></summary>
            {details(aggregateBilling(entry.items))}
            <button type="button" className="bill-link" onClick={()=>{chooseModel(entry.key);rowsTop.current?.focus({preventScroll:true});rowsTop.current?.scrollIntoView({block:'start'})}}>{c.records} ›</button>
          </details>)}
          {pager(c.byModel,currentModelPage,models.length,10,setModelPage)}
        </section>
        <section className="bill-panel bill-records" ref={rowsTop} tabIndex={-1}>
          <h2>{c.records}</h2>
          {!rows.length&&<p className="bill-note">{page.rows.length||hasPartial?c.noMatches:c.empty}</p>}
          {rows.slice(currentRequestPage*20,currentRequestPage*20+20).map((row,index)=><details key={JSON.stringify([period,day,model,currentRequestPage,index])} className="bill-row">
            <summary><strong>{modelName(row.model)}</strong><span>{row.day} · {row.status===undefined?c.unknown:typeof row.status==='number'?row.status:c.statuses[row.status]??c.unknown} · {withTokenUnit(magpieTotalTokens(row))}</span><b>{cost(row.costUsd)}</b></summary>
            {details(row)}
          </details>)}
          {pager(c.records,currentRequestPage,rows.length,20,index=>{setRequestPage(index);rowsTop.current?.scrollIntoView({block:'start'})})}
        </section>
        </>}
        </>}
        <details className="bill-panel bill-assistance" open={page.status!=='available'?true:undefined}>
          <summary><strong>{c.assistCosts}</strong></summary>
          <p className="bill-note">{c.assistCostsNote}</p>
          {!assistance.length&&<p className="bill-note">{c.unknown}</p>}
          {assistance.slice(currentAssistPage*10,currentAssistPage*10+10).map((row,index)=><div className="bill-title-cost" key={currentAssistPage*10+index}>
            <strong>{billingModel(row.modelLabel)??c.unknown}</strong><span>{row.day} · {row.throughMagpie?c.throughMagpie:c.otherProvider}</span>
            <b>{(['USD','CNY'] as const).flatMap(code=>{
              const range=row.currencies[code];if(!range)return []
              const formatter=new Intl.NumberFormat(locale,{style:'currency',currency:code,maximumFractionDigits:4,minimumFractionDigits:0})
              const print=(n:number)=>n>0&&n<0.0001?'< '+formatter.format(0.0001):formatter.format(n)
              return [print(range.min)+(range.min!==range.max?' – '+print(range.max):'')]
            }).join(' / ')||c.unknown}{row.partial?' · '+c.partialEstimate:''}</b>
          </div>)}
          {pager(c.assistCosts,currentAssistPage,assistance.length,10,setAssistPage)}
        </details>
      </main>
    </div>
  </dialog>
}
