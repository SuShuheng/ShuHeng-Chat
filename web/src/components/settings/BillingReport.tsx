import {useRef, useState} from 'react'
import {billingInPeriod,billingModel,billingMetricKeys,magpieTotalTokens,summarizeMagpieTokens,type BillingMetrics,type BillingPeriod} from '../../services/models/billingFields.js'
import {aggregateBilling,emptyBillingPeriod,groupBillingRows,knownCost,type BillingPage,type BillingRow} from '../../services/models/magpieBilling.js'
import {useBillingAssistance} from '../../services/chat/titleBilling.js'
import {BillingGlyph} from './BillingDateFilter.js'
import {BillingBars, BillingTrend} from './BillingCharts.js'
import {BillingStacked,billingPalette} from './BillingStacked.js'
import type {BillingCopy} from './BillingSettings.js'

type Measure = 'calls' | 'total' | 'costUsd' | 'input' | 'output'
type Props = {
  c:BillingCopy; locale:string; period:BillingPeriod; page:BillingPage
  cost:(n:number|undefined)=>string; quotaValue:(n:number|undefined,unit?:'USD'|'tokens')=>string
  quotaReset:(value:number|undefined)=>string
}

export function BillingReport({c,locale,period,page,cost,quotaValue,quotaReset}:Props) {
  const rowsTop=useRef<HTMLDetailsElement>(null)
  const [model,setModel]=useState('')
  const [day,setDay]=useState('')
  const [measure,setMeasure]=useState<Measure>('total')
  const [selection,setSelection]=useState<{source:BillingPage;items:BillingRow[];label:string}>()
  const [requestPage,setRequestPage]=useState(0)
  const [modelPage,setModelPage]=useState(0)
  const [assistPage,setAssistPage]=useState(0)
  const assistance=useBillingAssistance(s=>s.entries).filter(row=>billingInPeriod(row.day,period))
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:4})
  const percent=new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:1})
  const fmt=(key:Measure|keyof BillingMetrics,n:number|undefined)=>key==='costUsd'?cost(n):n===undefined?c.unknown:number.format(n)
  const withTokenUnit=(n:number|undefined)=>n===undefined?c.unknown:number.format(n)+' '+c.tokens
  const modelName=(name:string)=>name==='[unknown]'?c.unknown:name
  const choices=[...new Set(page.rows.map(row=>row.model))].sort()
  const filter=choices.includes(model)?model:''
  const rows=filter?page.rows.filter(row=>row.model===filter):page.rows
  const selected=selection?.source===page?selection:undefined
  const records=(selected?.items??rows).slice().sort((a,b)=>b.day.localeCompare(a.day))
  const hasPartial=page.hasMore||page.dropped
  const chooseModel=(value:string)=>{setModel(value);setSelection(undefined);setDay('');setRequestPage(0)}
  const viewRequests=(items:BillingRow[],label:string)=>{
    setSelection({source:page,items,label})
    setRequestPage(0)
    if(rowsTop.current) rowsTop.current.open=true
    rowsTop.current?.querySelector('summary')?.focus({preventScroll:true})
    rowsTop.current?.scrollIntoView({block:'start'})
  }
  const models=[...groupBillingRows(page.rows,row=>row.model)].map(([key,items])=>({key,items,cost:knownCost(items)}))
    .sort((a,b)=>(b.cost.value??-1)-(a.cost.value??-1)||a.key.localeCompare(b.key))
  const reportValue=(items:BillingRow[])=>{
    if(measure==='calls')return items.length
    if(measure==='total')return summarizeMagpieTokens(items).value
    if(measure==='costUsd')return knownCost(items).value
    return aggregateBilling(items.filter(row=>row[measure]!==undefined))[measure]
  }
  const compact=new Intl.NumberFormat(locale,{notation:"compact",maximumFractionDigits:1})
  const axisValue=(value:number)=>measure==="costUsd"?cost(value):compact.format(value)
  const palette=billingPalette(choices)
  const color=(name:string)=>palette.get(name)??'#4c8df5'
  const graph=[...groupBillingRows(rows,row=>row.day)].sort(([a],[b])=>a.localeCompare(b))
    .map(([label,items])=>({label,count:items.length,amount:knownCost(items).value,partial:hasPartial||knownCost(items).count<items.length}))
  const modelBars=models.map(entry=>({label:entry.key,count:entry.items.length,amount:reportValue(entry.items),partial:entry.items.some(row=>reportValue([row])===undefined)}))
    .sort((a,b)=>(b.amount??-1)-(a.amount??-1)||a.label.localeCompare(b.label))
    .slice(0,6)
  const ownSummary=page.summary
  const isEmpty=emptyBillingPeriod(page)
  const totals=ownSummary ? {value:ownSummary.costUsd,count:ownSummary.unpriced===undefined?undefined:ownSummary.calls-ownSummary.unpriced} : isEmpty ? {value:0,count:0} : knownCost(rows)
  const tokens=ownSummary ? {value:magpieTotalTokens(ownSummary),count:0} : isEmpty ? {value:0,count:0} : summarizeMagpieTokens(rows)
  const calls=ownSummary?.calls??rows.length
  const currentRequestPage=Math.min(requestPage,Math.max(0,Math.ceil(records.length/20)-1))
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
  return <div className="bill-content">
    {page.status==='available'&&<>
      <section className="bill-hero" aria-label={c.overview}>
        <div className="bill-kpis">
          <div className="bill-cost">
            <span className="bill-card-label"><BillingGlyph name="wallet"/>{c.known}</span>
            <strong>{cost(totals.value)}</strong>
            {totals.count!==undefined&&totals.count<calls&&<small>{c.priced.replace('{n}',number.format(totals.count))}</small>}
            {graph.length>0&&<BillingTrend axisValue={cost} points={graph} selected={day} format={cost}
              onSelect={setDay} inspect={label=>viewRequests(rows.filter(row=>row.day===label),label)} requestLabel={c.records} partialLabel={c.incompleteDay} chartLabel={c.byDay} filterLabel={c.date} peakLabel={c.peak}/>}
          </div>
          <div><span className="bill-card-label"><BillingGlyph name="tokens"/>{c.totalTokens}</span>
            <strong>{fmt('total',tokens.value)}</strong>
            {!ownSummary&&tokens.count<calls&&<small>{c.tokenCoverage.replace('{n}',number.format(tokens.count)).replace('{total}',number.format(rows.length))}</small>}
          </div>
          <div><span className="bill-card-label"><BillingGlyph name="activity"/>{c.apiCalls}</span>
            <strong>{number.format(calls)}</strong>
          </div>
        </div>
        <p className="bill-note">{ownSummary?c.keySummary:<>{filter?c.filteredCount.replace('{n}',number.format(rows.length))+' · ':''}{c.count.replace('{n}',number.format(page.rows.length))}{page.total!==undefined&&hasPartial?' / '+number.format(page.total):''}{hasPartial?' · '+c.partial:''}{page.hasMore?' '+c.narrowRange:''}</>}</p>
      </section>
      {ownSummary&&<section className="bill-panel" aria-label={c.keySummary}>
        <h2>{c.keySummary}</h2><p>{c.summaryOnly}</p>{details(ownSummary)}
      </section>}
      {isEmpty&&<p className="bill-note">{c.empty}</p>}
      {!ownSummary&&page.rows.length>0&&<div className="bill-controls">
        <select value={filter} aria-label={c.modelFilter} onChange={e=>chooseModel(e.target.value)}>
          <option value="">{c.allModels}</option>
          {choices.map(name=><option key={name} value={name}>{modelName(name)}</option>)}
        </select>
        <select aria-label={c.modelUsage} value={measure} onChange={e=>setMeasure(e.target.value as Measure)}>
          <option value="costUsd">{c.metrics.costUsd}</option><option value="total">{c.totalTokens}</option>
          <option value="calls">{c.apiCalls}</option><option value="input">{c.uncachedInput}</option><option value="output">{c.metrics.output}</option>
        </select>
      </div>}
      <div className="bill-panels">
        {modelBars.length>0&&<section className="bill-panel">
          <h2>{c.modelRanking}</h2>
          <BillingBars entries={modelBars} selected={filter} format={value=>fmt(measure,value)}
            onSelect={chooseModel} name={modelName} color={color}/>
          {models.length>6&&<p className="bill-note">{c.topModels}</p>}
        </section>}
        {page.quotas.length>0&&<section className="bill-panel">
          <h2>{c.quota}</h2>
          {page.quotas.map((q,index)=><div className="bill-quota-row" key={index}>
            <span>{c.quotaLabels[q.label]} · {c.remaining}</span>
            <b>{quotaValue(q.remaining,q.unit)}</b>
            {q.usedPercent!==undefined&&q.usedPercent<=100&&<progress value={q.usedPercent} max={100} aria-label={c.used}/>}
            <span>{c.limit} {quotaValue(q.limit,q.unit)} {q.usedPercent!==undefined?' · '+c.used+' '+percent.format(q.usedPercent/100):''}</span>
            <span>{c.reset} {quotaReset(q.resetAt)}</span>
          </div>)}
        </section>}
      </div>
      {rows.length>0&&<>
        <section className="bill-panel bill-analytics">
          <BillingStacked key={filter} rows={rows} pagePartial={hasPartial} c={c} color={color} modelName={modelName}
            axisValue={axisValue} amount={value=>fmt(measure,value)} tokens={withTokenUnit} cost={cost} count={value=>number.format(value)}
            percent={value=>percent.format(value)} value={reportValue} viewRequests={viewRequests}>
            <div className="bill-stats">
              <div><span>{c.totalTokens}</span><b>{fmt('total',tokens.value)}</b></div>
              <div><span>{c.apiCalls}</span><b>{number.format(calls)}</b></div>
              <div><span>{c.known}</span><b>{cost(totals.value)}</b></div>
            </div>
          </BillingStacked>
          {measure==='total'&&tokens.count<calls&&<p className="bill-note">{c.tokenNote}</p>}
        </section>
        <details className="bill-panel bill-ledger">
          <summary><strong>{c.byModel}</strong></summary>
          {models.slice(currentModelPage*10,currentModelPage*10+10).map(entry=><details key={entry.key} className="bill-row">
            <summary><strong>{modelName(entry.key)}</strong><span>{number.format(entry.items.length)} · {c.calls} · {withTokenUnit(magpieTotalTokens(aggregateBilling(entry.items)))}</span><b>{cost(entry.cost.value)}{entry.cost.count<entry.items.length?'*':''}</b></summary>
            {details(aggregateBilling(entry.items))}
            <button type="button" className="bill-link" onClick={()=>viewRequests(entry.items,modelName(entry.key))}>{c.records} ›</button>
          </details>)}
          {pager(c.byModel,currentModelPage,models.length,10,setModelPage)}
        </details>
        <details className="bill-panel bill-ledger bill-records" ref={rowsTop}>
          <summary><strong>{c.records}</strong> · {number.format(records.length)}</summary>
          {selected&&<button type="button" className="bill-link" aria-label={c.clear} onClick={()=>{setSelection(undefined);setRequestPage(0)}}>{selected.label} ×</button>}
          {records.slice(currentRequestPage*20,currentRequestPage*20+20).map((row,index)=><details key={JSON.stringify([period,selected?.label,filter,currentRequestPage,index,row.day,row.model])} className="bill-row">
            <summary><strong>{modelName(row.model)}</strong><span>{row.day} · {row.status===undefined?c.unknown:typeof row.status==='number'?row.status:c.statuses[row.status]??c.unknown} · {withTokenUnit(magpieTotalTokens(row))}</span><b>{cost(row.costUsd)}</b></summary>
            {details(row)}
          </details>)}
          {pager(c.records,currentRequestPage,records.length,20,index=>{setRequestPage(index);rowsTop.current?.scrollIntoView({block:'start'})})}
        </details>
      </>}
    </>}
        <details className="bill-panel bill-ledger bill-assistance" open={page.status!=='available'?true:undefined}>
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
  </div>
}
