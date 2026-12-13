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

// Keep status animation separate from billing reads: changing the sticker
// never re-requests data, and replacing this component clears the interval.
function BillingSticker({loading,label}:{loading:boolean;label:string}) {
  const [frame,setFrame]=useState(0)
  useEffect(()=>{
    if(!loading)return
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
    let timer:number|undefined
    const sync=()=>{
      window.clearInterval(timer)
      if(!motion.matches&&!document.hidden)timer=window.setInterval(()=>setFrame(n=>(n+1)%4),1000)
    }
    sync()
    motion.addEventListener('change',sync)
    document.addEventListener('visibilitychange',sync)
    return ()=>{
      window.clearInterval(timer)
      motion.removeEventListener('change',sync)
      document.removeEventListener('visibilitychange',sync)
    }
  },[loading])
  return <div className="bill-sticker" role="status" data-state={loading?'loading':'vip'}>
    <div aria-hidden="true">
      {(loading?[1,2,3,4]:[4]).map(n=><img key={n} width="148" height="148"
        alt="" src={'./static/billing/resume-'+n+'.png'} hidden={loading&&n!==frame+1}/>)}
    </div>
    <span>{label}</span>
  </div>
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
  const vip=period==='all'&&!busy&&!home&&homeError?.status==='unavailable'&&homeError.reason==='unrestricted'
  const noLedger=period==='all'&&!busy&&!home&&homeError?.reason==='no-ledger'
  const emptyAll=!busy&&!homeError&&period==='all'&&!home?.quotas.length&&emptyBillingPeriod(home)
  return <div className="billing-settings" data-billing-settings>
    <div className="bill-toolbar">
      <span className="bill-app-badge" title={c.scope}><BillingGlyph name="wallet"/>Magpie</span>
      {!vip&&!noLedger&&<BillingDateFilter c={c} locale={locale} busy={busy} period={period} onChange={read} />}
      <button className="bill-refresh" type="button" aria-label={c.refresh} title={c.refresh} disabled={busy} onClick={()=>void read(period)}><BillingGlyph name="refresh"/></button>
    </div>
    {busy&&!home?<BillingSticker key="waiting" loading label={c.loading}/>:
      vip?<BillingSticker key="vip" loading={false} label={c.vip}/>:
      noLedger||emptyAll?<p role="status" className="bill-empty">{c.noLedger}</p>:<>
    <div role="status" className="bill-note">
      {busy ? c.loading : homeError && (home ? c.keepPage : errorText(homeError))}
    </div>
    <BillingReport key={period} c={c} locale={locale} period={period} page={home??{status:'unavailable',rows:[],quotas:[],hasMore:false,received:0,dropped:false}}
      cost={cost} quotaValue={quotaValue} quotaReset={quotaReset} />
    <p className="bill-note">{c.scope} {c.onDevice}</p>
    </>}
  </div>
}
