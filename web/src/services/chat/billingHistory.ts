import type { BillingCall, PriceSnapshot } from './billing.js'
import type { BillingUsage } from './billingUsage.js'
import { deepSeekUSD,magpiePricingSource,pricingLinks,type UnitRates } from './pricingCatalog.js'

const object=(v:unknown) => v && typeof v==='object' && !Array.isArray(v)?v as Record<string,unknown>:undefined
const number=(v:unknown,max:number,integer=false) => typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max&&(!integer||Number.isSafeInteger(v)) ? v:undefined
const text=(v:unknown,max:number) => typeof v==='string'&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)?v:undefined
const day=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v:undefined
const currency=(v:unknown)=>v==='CNY'||v==='USD'?v:undefined
const usage=(raw:unknown):BillingUsage|undefined=>{
  const v=object(raw)
  if (!v) return
  const ts=(key:string)=>number(v[key],10_000_000,true)
  const input=ts('input_tokens'),output=ts('output_tokens'),read=ts('cache_read_input_tokens'),write=ts('cache_creation_input_tokens')
  if(input===undefined||output===undefined||read===undefined||write===undefined) return
  return {input_tokens:input,output_tokens:output,cache_read_input_tokens:read,cache_creation_input_tokens:write,
    billing_cache_split_known:typeof v.billing_cache_split_known==='boolean'?v.billing_cache_split_known:undefined,
    billing_standard_text:typeof v.billing_standard_text==='boolean'?v.billing_standard_text:undefined,
    billing_service_tier:text(v.billing_service_tier,24), billing_cache_write_5m:ts('billing_cache_write_5m'),
    billing_cache_write_1h:ts('billing_cache_write_1h'), billing_reasoning_tokens:ts('billing_reasoning_tokens'),
    billing_non_text_output_tokens:ts('billing_non_text_output_tokens')}
}
const rates=(raw:unknown):UnitRates|undefined=>{
  const v=object(raw)
  if(!v) return
  const cacheMiss=number(v.cacheMiss,100_000),output=number(v.output,100_000)
  if(cacheMiss===undefined||output===undefined) return
  return {cacheMiss,output,cacheHit:number(v.cacheHit,100_000),cacheWrite:number(v.cacheWrite,100_000),cacheWriteLong:number(v.cacheWriteLong,100_000)}
}
const snapshot=(raw:unknown):PriceSnapshot|undefined=>{
  const v=object(raw)
  if(!v) return
  const model=text(v.model,256),region=text(v.region,100),tier=text(v.tier,100),checked=day(v.checked),unit=rates(v.rates),money=currency(v.currency)
  const origin=v.origin==='builtin'||v.origin==='live'?v.origin:undefined
  if(!model||!region||!tier||!checked||!unit||!money||!origin) return
  const key=String(v.source??'')
  if(key!=='magpie'&&!Object.hasOwn(pricingLinks,key)) return
  const source=key as PriceSnapshot['source']
  const url=source==='magpie'?magpiePricingSource:source==='deepseek'&&money==='USD'?deepSeekUSD:pricingLinks[source]
  return {source,url,model,region,tier,checked,currency:money,origin,rates:unit,upperRates:rates(v.upperRates),
    retrieved:number(v.retrieved,8.64e15,true),context:number(v.context,100_000_000,true),
    referenceOnly:v.referenceOnly===true||undefined,currencyUnverified:v.currencyUnverified===true||undefined}
}
const legacy=(raw:unknown):BillingCall['tariff']=>{
  const v=object(raw)
  if (!v) return
  const checked=day(v.checked)
  const unit=(r:unknown)=>{
    const value=object(r)
    if (!value) return
    const cacheHit=number(value.cacheHit,10_000_000),cacheMiss=number(value.cacheMiss,10_000_000),output=number(value.output,10_000_000)
    if(cacheHit!==undefined&&cacheMiss!==undefined&&output!==undefined) return {cacheHit,cacheMiss,output}
    return undefined
  }
  const offPeak=unit(v.offPeak),peak=unit(v.peak)
  if(checked&&offPeak&&peak) return {checked,offPeak,peak,possiblePeak:v.possiblePeak===true,currency:currency(v.currency)}
  return undefined
}
export const validateBillingHistory=(raw:unknown):BillingCall[]|undefined=>{
  if(!Array.isArray(raw)) return
  const calls=raw.slice(-128).flatMap((raw):BillingCall[]=>{
    const v=object(raw),model=text(v?.model,256),mode=v?.mode
    if(!v||!model||(mode!=='official'&&mode!=='custom'&&mode!=='unknown'))return []
    const purpose=v.purpose==='search'||v.purpose==='image-generation'||v.purpose==='image-edit'||v.purpose==='prompt-assistance'||v.purpose==='title'?v.purpose:undefined
    const searchProvider=v.searchProvider==='magpie'||v.searchProvider==='deepseek'?v.searchProvider:undefined
    const price=snapshot(v.price),quote=snapshot(v.channelQuote),alternate=snapshot(v.alternatePrice)
    return [{model,mode,purpose,searchProvider,usage:usage(v.usage),tariff:legacy(v.tariff),
      price:price?.source!=='openrouter'?price:undefined,channelQuote:quote?.source==='openrouter'?quote:undefined,
      alternatePrice:alternate?.source==='deepseek'?{...alternate,referenceOnly:true}:undefined}]
  })
  return calls.length?calls:undefined
}
