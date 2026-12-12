import {useEffect, useRef, useState} from 'react'
import {useNativeProvider} from '../../services/api/nativeBridge.js'
import {useSettings} from '../../services/settings.js'
import {type BillingPeriod, billingPeriods} from '../../services/models/billingFields.js'
import {billingPageSize, getMagpieBilling, knownCost, type BillingPage} from '../../services/models/magpieBilling.js'
import {useBillingAssistance} from '../../services/chat/titleBilling.js'
import {BillingReport} from './BillingReport.js'
import {billingStrings} from './billingStrings.js'
import './billingSettings.css'

export type BillingCopy = typeof billingStrings['en-US']
export function BillingSettings() {
  const locale = useSettings(s => s.locale)
  const epoch = useNativeProvider(s => s.status?.epoch)
  return <BillingView key={epoch ?? ''} epoch={epoch} locale={locale} />
}

function BillingView({epoch, locale}: {epoch?:string; locale:keyof typeof billingStrings}) {
  const c = billingStrings[locale]
  const [period, setPeriod] = useState<BillingPeriod>('7d')
  const [home, setHome] = useState<BillingPage | null>(null)
  const [report, setReport] = useState<{page:BillingPage;offset:number;cachedOverview?:true} | null>(null)
  const [homeError, setHomeError] = useState('')
  const [reportError, setReportError] = useState('')
  const hasTitleCosts=useBillingAssistance(s=>s.entries.length>0)
  const [busy,setBusy] = useState(true)
  const token = useRef(0)
  const opener = useRef<HTMLButtonElement>(null)
  const number = new Intl.NumberFormat(locale,{maximumFractionDigits:4})
  const currency = new Intl.NumberFormat(locale,{style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:4})
  const cost=(n:number|undefined)=> n===undefined ? c.unknown : n>0 && n<0.0001 ? '< '+currency.format(0.0001) : currency.format(n)
  const quotaValue=(n:number|undefined,unit?:'USD'|'tokens')=> n===undefined ? c.unknown : unit==='USD' ? cost(n) : number.format(n)+(unit==='tokens'?' '+c.tokens:'')
  const quotaReset=(value:number|undefined)=>value===undefined ? c.unknown : new Date(value).toLocaleString(locale)
  const errorText=(next:BillingPage)=> next.reason==='no-key' ? c.noKey : next.reason==='forbidden' ? c.forbidden :
    next.reason==='unscoped' ? c.unscoped : next.status==='unsupported' ? c.unsupported : c.unavailable

  const read = async (range:BillingPeriod) => {
    const id=++token.current
    setBusy(true)
    const next=await getMagpieBilling(range,0)
    if (id!==token.current || epoch!==useNativeProvider.getState().status?.epoch) return
    setBusy(false)
    if(next.status!=='available'){
      setHomeError(errorText(next))
      if(next.reason!=='transient') {
        setHome(null)
        setReport(null)
      }
      return
    }
    setHomeError('')
    setHome(next)
  }
  useEffect(()=>{
    void read('7d')
    return ()=>{token.current++}
  // This component remounts for a changed native credential epoch.
  },[])
  const close=()=>{
    // Leave an in-flight authorization check valid, so a late denial still
    // clears the overview. Closing is disabled only for navigation state, not security.
    setReport(null)
    ++reportGeneration.current
    requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}))
  }
  const reportGeneration=useRef(0)
  const guardedPage=(offset:number)=>{
    if(!report || busy) return
    const range=period
    const generation=reportGeneration.current
    const id=++token.current
    setReportError('')
    setBusy(true)
    void getMagpieBilling(range,offset).then(next=>{
      if(id!==token.current || epoch!==useNativeProvider.getState().status?.epoch) return
      setBusy(false)
      if(next.status!=='available' && next.reason!=='transient') {
        setHome(null)
        setReport(null)
        setHomeError(errorText(next))
      } else if(generation===reportGeneration.current) {
        if(next.status==='available')setReport({page:next,offset})
        else setReportError(c.keepPage)
      }
    })
  }
  const ownSummary=home?.summary
  const summary=knownCost(home?.rows??[])
  const quota=home?.quotas[0]
  const incomplete=home?.hasMore || home?.dropped
  return <div className="billing-settings" data-billing-settings>
    <p className="bill-note">{c.scope}</p>
    <div role="group" aria-label={c.range} className="bill-range">
      {billingPeriods.map(item=><button type="button" key={item} aria-pressed={item===period} disabled={busy} onClick={()=>{
        if(item===period)return
        setPeriod(item)
        setHome(null)
        setHomeError('')
        void read(item)
      }}>{c.periods[item]}</button>)}
      <button type="button" disabled={busy} onClick={()=>void read(period)}>{c.refresh}</button>
    </div>
    {!report && <div role="status" className="bill-note">
      {busy && c.loading}{!busy && homeError && (home ? c.keepPage : homeError)}
    </div>}
    <div className="bill-home-card">
      <span>{c.known}</span><strong>{cost(ownSummary ? ownSummary.costUsd : summary.value)}</strong>
      {ownSummary&&<p className="bill-note">{c.keySummary} · {c.apiCalls} {number.format(ownSummary.calls)}
        {ownSummary.unpriced ? ' · '+c.priced.replace('{n}',number.format(ownSummary.calls-ownSummary.unpriced)) : ''}</p>}
      {home && !ownSummary && <p className="bill-note">{c.count.replace('{n}',number.format(home.rows.length))}{incomplete?' · '+c.partial:''}
        {summary.count<home.rows.length?' · '+c.priced.replace('{n}',number.format(summary.count)):''}</p>}
      {home && !ownSummary && !home.rows.length && !incomplete && <p>{c.empty}</p>}
      {quota && <div className="bill-home-quota">
        <span>{c.remaining}<b>{quotaValue(quota.remaining,quota.unit)}</b></span>
        <span>{c.reset}<b>{quotaReset(quota.resetAt)}</b></span>
      </div>}
    </div>
    <button ref={opener} className="bill-primary" type="button" disabled={busy || (!home && !hasTitleCosts)} onClick={()=>{
      setReportError('')
      if(home)setReport({page:home,offset:0,cachedOverview:true})
      else if(hasTitleCosts)setReport({offset:0,page:{status:'unavailable',rows:[],quotas:[],hasMore:false,received:0,dropped:false}})
    }}>{c.detail}<span aria-hidden="true">↗</span></button>
    {report && <BillingReport c={c} locale={locale} period={period} page={report.page} offset={report.offset}
      busy={busy} error={reportError || (report.cachedOverview && homeError ? c.keepPage : '')} homeError={homeError} onClose={close} onPage={guardedPage} cost={cost} quotaValue={quotaValue} quotaReset={quotaReset}
      gatewayPageSize={billingPageSize} />}
  </div>
}
