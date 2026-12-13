import {useEffect, useRef, useState} from 'react'
import {useNativeProvider} from '../../services/api/nativeBridge.js'
import {useSettings} from '../../services/settings.js'
import {type BillingPeriod} from '../../services/models/billingFields.js'
import {emptyBillingPeriod, getMagpieBillingHistory, knownCost, type BillingPage} from '../../services/models/magpieBilling.js'
import {useBillingAssistance} from '../../services/chat/titleBilling.js'
import {BillingReport} from './BillingReport.js'
import {BillingDateFilter,BillingGlyph} from './BillingDateFilter.js'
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
  const [period, setPeriod] = useState<BillingPeriod>('all')
  const [home, setHome] = useState<BillingPage | null>(null)
  const [report, setReport] = useState(false)
  const loadedPeriod=useRef<BillingPeriod>()
  const [homeError, setHomeError] = useState('')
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
    const current=()=>id===token.current && epoch===useNativeProvider.getState().status?.epoch
    const samePeriod=loadedPeriod.current===range
    setPeriod(range)
    if(!samePeriod)setHome(null)
    setHomeError('')
    setBusy(true)
    const next=await getMagpieBillingHistory(range,current,progress=>{
      if(current()){loadedPeriod.current=range;setHome(progress)}
    })
    if(!next || !current()) return
    setBusy(false)
    if(next.status!=='available'){
      setHomeError(errorText(next))
      if(next.reason!=='transient' || !samePeriod) {
        setHome(null)
        loadedPeriod.current=undefined
      }
      return
    }
    loadedPeriod.current=range
    setHome(next)
  }
  useEffect(()=>{
    void read('all')
    return ()=>{token.current++}
  // This component remounts for a changed native credential epoch.
  },[])
  const close=()=>{
    setReport(false)
    requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}))
  }
  const ownSummary=home?.summary
  const isEmpty=emptyBillingPeriod(home)
  const summary=knownCost(home?.rows??[])
  const quota=home?.quotas[0]
  const incomplete=home?.hasMore || home?.dropped
  return <div className="billing-settings" data-billing-settings>
    <div className="bill-home-heading"><span className="bill-app-badge"><BillingGlyph name="wallet"/>Magpie</span><p className="bill-note">{c.scope}</p></div>
    <div className="bill-toolbar">
      <BillingDateFilter c={c} locale={locale} busy={busy} period={period} onChange={read} />
      <button className="bill-refresh" type="button" aria-label={c.refresh} title={c.refresh} disabled={busy} onClick={()=>void read(period)}><BillingGlyph name="refresh"/></button>
    </div>
    {!report && <div role="status" className="bill-note">
      {busy && c.loading}{!busy && homeError && (home ? c.keepPage : homeError)}
    </div>}
    <div className="bill-home-card">
      <span className="bill-card-label"><BillingGlyph name="wallet"/>{c.known}</span><strong>{cost(ownSummary ? ownSummary.costUsd : isEmpty ? 0 : summary.value)}</strong>
      {ownSummary&&<p className="bill-note">{c.keySummary} · {c.apiCalls} {number.format(ownSummary.calls)}
        {ownSummary.unpriced ? ' · '+c.priced.replace('{n}',number.format(ownSummary.calls-ownSummary.unpriced)) : ''}</p>}
      {home && !ownSummary && <p className="bill-note">{c.count.replace('{n}',number.format(home.rows.length))}{incomplete&&home.total!==undefined?' / '+number.format(home.total):''}{incomplete?' · '+c.partial:''}
        {summary.count<home.rows.length?' · '+c.priced.replace('{n}',number.format(summary.count)):''}</p>}
      {isEmpty && <p>{c.empty}</p>}
      {quota && <div className="bill-home-quota">
        <span>{c.remaining}<b>{quotaValue(quota.remaining,quota.unit)}</b></span>
        <span>{c.reset}<b>{quotaReset(quota.resetAt)}</b></span>
      </div>}
    </div>
    <button ref={opener} className="bill-primary" type="button" disabled={busy || (!home && !hasTitleCosts)}
      onClick={()=>setReport(true)}>{c.detail}<BillingGlyph name="arrow"/></button>
    {report && <BillingReport c={c} locale={locale} period={period} page={home??{status:'unavailable',rows:[],quotas:[],hasMore:false,received:0,dropped:false}}
      dateFilter={<BillingDateFilter c={c} locale={locale} busy={busy} period={period} onChange={read} />}
      busy={busy} homeError={homeError} onClose={close} cost={cost} quotaValue={quotaValue} quotaReset={quotaReset} />}
  </div>
}
