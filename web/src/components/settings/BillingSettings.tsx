import {useEffect, useRef, useState} from 'react'
import {useNativeProvider} from '../../services/api/nativeBridge.js'
import {useSettings} from '../../services/settings.js'
import {type BillingPeriod} from '../../services/models/billingFields.js'
import {emptyBillingPeriod, getMagpieBillingHistory, type BillingPage} from '../../services/models/magpieBilling.js'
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
  const loadedPeriod=useRef<BillingPeriod>()
  const [homeError, setHomeError] = useState<Pick<BillingPage,'reason'|'status'>>()
  const [busy,setBusy] = useState(true)
  const token = useRef(0)
  const number = new Intl.NumberFormat(locale,{maximumFractionDigits:4})
  const currency = new Intl.NumberFormat(locale,{style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:4})
  const cost=(n:number|undefined)=> n===undefined ? c.unknown : n>0 && n<0.0001 ? '< '+currency.format(0.0001) : currency.format(n)
  const quotaValue=(n:number|undefined,unit?:'USD'|'tokens')=> n===undefined ? c.unknown : unit==='USD' ? cost(n) : number.format(n)+(unit==='tokens'?' '+c.tokens:'')
  const quotaReset=(value:number|undefined)=>value===undefined ? c.unknown : new Date(value).toLocaleString(locale)
  const errorText=(next:Pick<BillingPage,'reason'|'status'>)=> next.reason==='no-ledger' ? c.unsupported : next.reason==='no-key' ? c.noKey : next.reason==='forbidden' ? c.forbidden :
    next.reason==='unscoped' ? c.unscoped : next.status==='unsupported' ? c.unsupported : c.unavailable

  const read = async (range:BillingPeriod) => {
    const id=++token.current
    const current=()=>id===token.current && epoch===useNativeProvider.getState().status?.epoch
    const samePeriod=loadedPeriod.current===range
    setPeriod(range)
    if(!samePeriod)setHome(null)
    setHomeError(undefined)
    setBusy(true)
    const next=await getMagpieBillingHistory(range,current)
    if(!next || !current()) return
    setBusy(false)
    if(next.status!=='available'){
      setHomeError({status:next.status,reason:next.reason})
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
  const noLedger=period==='all'&&!busy&&!home&&homeError?.reason==='no-ledger'
  const emptyAll=!busy&&!homeError&&period==='all'&&!home?.quotas.length&&emptyBillingPeriod(home)
  return <div className="billing-settings" data-billing-settings>
    <div className="bill-toolbar">
      <span className="bill-app-badge" title={c.scope}><BillingGlyph name="wallet"/>Magpie</span>
      {!noLedger&&<BillingDateFilter c={c} locale={locale} busy={busy} period={period} onChange={read} />}
      <button className="bill-refresh" type="button" aria-label={c.refresh} title={c.refresh} disabled={busy} onClick={()=>void read(period)}><BillingGlyph name="refresh"/></button>
    </div>
    {noLedger||emptyAll?<p role="status" className="bill-empty">{c.noLedger}</p>:<>
    <div role="status" className="bill-note">
      {busy ? c.loading : homeError && (home ? c.keepPage : errorText(homeError))}
    </div>
    <BillingReport key={period} c={c} locale={locale} period={period} page={home??{status:'unavailable',rows:[],quotas:[],hasMore:false,received:0,dropped:false}}
      cost={cost} quotaValue={quotaValue} quotaReset={quotaReset} />
    <p className="bill-note">{c.scope} {c.onDevice}</p>
    </>}
  </div>
}
