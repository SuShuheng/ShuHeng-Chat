import type { MessageUsage } from '../api/types.js'
import type { BillingUsage } from './billingUsage.js'
import { freezePricing, getPriceSnapshots, prepareBillingPricing, pricingLinks, type BillingCurrency, type PriceSnapshot, type PricingOptions } from './pricingCatalog.js'

export { prepareBillingPricing, startPricingRefresh } from './pricingCatalog.js'
export type { BillingCurrency, PriceSnapshot, PricingOptions } from './pricingCatalog.js'
export const PRICE_URL = pricingLinks.deepseek
export const PRICE_CHECKED = '2026-12-08'
const MONEY_FACT = 100_000_000

// Existing on-device histories use rates in hundredths of a yuan per million tokens.
export type BillingRates = { cacheHit: number; cacheMiss: number; output: number }
export type BillingCall = {
  mode: 'official' | 'custom' | 'unknown'
  model: string
  purpose?: 'search' | 'image-generation' | 'image-edit' | 'prompt-assistance' | 'title'
  searchProvider?: 'magpie' | 'deepseek'
  usage?: BillingUsage
  price?: PriceSnapshot
  channelQuote?: PriceSnapshot
  alternatePrice?:PriceSnapshot
  tariff?: { checked: string; offPeak: BillingRates; peak: BillingRates; possiblePeak: boolean; currency?:BillingCurrency }
}
/** Main streaming can replace its message from an earlier in-memory copy.
 * Keep the asynchronous title charge attached to that original message. */
export const retainTitleBilling=(current?:BillingCall[],incoming?:BillingCall[]):BillingCall[]|undefined=>{
  const title=current?.find(call=>call.purpose==='title')
  if (!title || incoming?.some(call=>call.purpose==='title')) return incoming
  return [...(incoming??[]),title]
}

export const captureBillingPricing = (
  mode:BillingCall['mode'], model:string, start:number, options?:PricingOptions
) => {
  const selected=options ? {...options} : undefined
  prepareBillingPricing(mode,model,selected)
  const pricing=freezePricing(selected,start)
  const capture=(usage?:MessageUsage, finish=Date.now(), responseModel=model,confirmed=true):BillingCall => {
    if (selected?.kind==='magpie'&&!confirmed) return {mode,model:responseModel,usage}
    const {officialPrice,channelQuote,alternatePrice}=getPriceSnapshots(mode,responseModel,start,finish,usage,selected,pricing,model)
    return {mode,model:responseModel,usage,price:officialPrice,channelQuote,alternatePrice}
  }
  return Object.assign(capture,{ready:pricing.ready})
}

export const billingCall = (
  mode: BillingCall['mode'], model: string, start: number, finish: number, usage?: MessageUsage, options?:PricingOptions
): BillingCall => {
  prepareBillingPricing(mode,model,options)
  const { officialPrice, channelQuote, alternatePrice } = getPriceSnapshots(mode,model,start,finish,usage,options)
  return { mode,model,usage,price:officialPrice,channelQuote,alternatePrice }
}

export type BillingCounts = BillingRates & { cacheWrite:number; cacheKnown:boolean; total:number; reasoning?:number; shortWrite?:number; longWrite?:number }
export const tokensForBilling = (usage?: BillingUsage): BillingCounts | undefined => {
  if (!usage) return
  const { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens } = usage
  const valid = [input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens]
    .every(n => Number.isSafeInteger(n) && n >= 0 && n <= 10_000_000)
  if (!valid) return
  return { cacheHit:cache_read_input_tokens, cacheMiss:input_tokens, cacheWrite:cache_creation_input_tokens,
    output:output_tokens,total:input_tokens+cache_creation_input_tokens+cache_read_input_tokens+output_tokens,
    cacheKnown:usage.billing_cache_split_known!==false, reasoning:usage.billing_reasoning_tokens,
    shortWrite:usage.billing_cache_write_5m, longWrite:usage.billing_cache_write_1h }
}
export const amountFor = (tokens: number, rate: number) => tokens * rate / MONEY_FACT
export const unitAmount = (tokens:number, rate:number) => tokens*rate/1_000_000
export type CostRange = { min:number;max:number }
export const legacyPrice = (call:BillingCall):PriceSnapshot|undefined => {
  const t=call.tariff
  if (!t) return
  const convert=(r:BillingRates) => ({cacheMiss:r.cacheMiss/100,cacheHit:r.cacheHit/100,cacheWrite:r.cacheMiss/100,output:r.output/100})
  return { source:'deepseek', model:call.model, url:PRICE_URL,currency:t.currency??'CNY',
    checked:t.checked, region:'Global',tier:t.possiblePeak?'Off-peak to peak':'Off-peak', rates:convert(t.offPeak),
    ...(t.possiblePeak&&{upperRates:convert(t.peak)}),origin:'builtin',context:1_000_000 }
}
export const messagePrice = (call:BillingCall):PriceSnapshot|undefined => call.price ?? legacyPrice(call)
export const costBreakdown = (counts:BillingCounts, price:PriceSnapshot) => {
  const min=price.rates, max=price.upperRates??min
  type Name='cacheHit'|'cacheMiss'|'cacheWrite'|'write5m'|'write1h'|'output'
  const lines:{name:Name; count:number|undefined; minRate:number|undefined;maxRate:number|undefined;amount:CostRange|undefined}[]=[]
  const add=(name:Name,count:number|undefined,minRate:number|undefined,maxRate:number|undefined)=>{
    const amount=count===0?{min:0,max:0}:(
      count!==undefined&&minRate!==undefined&&maxRate!==undefined ?
        {min:unitAmount(count,minRate),max:unitAmount(count,maxRate)} : undefined)
    lines.push({name,count,minRate,maxRate,amount})
  }
  add('cacheHit',counts.cacheKnown?counts.cacheHit:undefined,min.cacheHit,max.cacheHit)
  add('cacheMiss',counts.cacheKnown?counts.cacheMiss:undefined,min.cacheMiss,max.cacheMiss)
  if (counts.shortWrite!==undefined&&counts.longWrite!==undefined&&counts.shortWrite+counts.longWrite===counts.cacheWrite) {
    add('write5m',counts.shortWrite,min.cacheWrite,max.cacheWrite)
    add('write1h',counts.longWrite,min.cacheWriteLong,max.cacheWriteLong)
  } else if (counts.cacheWrite>0||min.cacheWrite!==undefined) {
    add('cacheWrite',counts.cacheKnown?counts.cacheWrite:undefined,min.cacheWrite,max.cacheWriteLong??max.cacheWrite)
  }
  add('output',counts.output,min.output,max.output)
  const cost=lines.every(line=>line.amount) ? lines.reduce(
    (sum,x)=>({min:sum.min+x.amount!.min,max:sum.max+x.amount!.max}), {min:0,max:0}
  ) : undefined
  return {lines,cost}
}
export const billingTotal = (calls?: BillingCall[], earlierUnknown = false) => {
  const byCurrency:Partial<Record<BillingCurrency,CostRange>>={}
  let known=0,unknown=0,tokens=0,used=0
  for (const call of calls ?? []) {
    const counts=tokensForBilling(call.usage)
    if (counts){tokens+=counts.total;used++}
    const price=messagePrice(call)
    const cost=counts&&price&&price.source!=='openrouter' && !price.currencyUnverified ? costBreakdown(counts,price).cost : undefined
    if (!price||!cost){unknown++;continue}
    const prior=byCurrency[price.currency]??{min:0,max:0}
    // Preserve sub-cent rates while trimming insignificant binary rounding noise.
    byCurrency[price.currency]={min:Number((prior.min+cost.min).toPrecision(15)),max:Number((prior.max+cost.max).toPrecision(15))}
    known++
  }
  return {min:byCurrency.CNY?.min??0,max:byCurrency.CNY?.max??0,byCurrency,known,unknown,
    partial:earlierUnknown||unknown>0,tokens:used?tokens:undefined}
}
