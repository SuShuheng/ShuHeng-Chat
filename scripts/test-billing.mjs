import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const file = name => pathToFileURL(join(process.argv[2], 'services', 'chat', name + '.js')).href
const { amountFor, billingCall, billingTotal, captureBillingPricing, retainTitleBilling, costBreakdown, tokensForBilling } = await import(file('billing'))
const { normalizeBillingUsage } = await import(file('billingUsage'))
const { parseOfficialRates, parseRouterRates, getPriceSnapshots, prepareBillingPricing, parseMagpieRates, readBillingCurrency } = await import(file('pricingCatalog'))
const time = h => Date.parse('2026-12-08T' + h + ':00+08:00')
const CNY={currency:'CNY'}
const usage = {input_tokens:113,output_tokens:344,cache_read_input_tokens:0,cache_creation_input_tokens:0}
const quiet = billingCall('official','deepseek-flash',time('12:52'),time('12:52'),usage,CNY)
const peak = billingCall('official','deepseek-v4.1-flash-1017',time('09:01'),time('09:02'),usage,CNY)
const pro = billingCall('official','deepseek-v4-pro',time('18:00'),time('18:01'),{...usage,cache_read_input_tokens:100},CNY)
const openai = billingCall('custom','gpt-5-mini',time('12:52'),time('12:52'),usage,{base:'https://api.openai.com/v1'})
const anthropicUsage = normalizeBillingUsage('messages',{
   input_tokens:100,output_tokens:200,cache_read_input_tokens:50,cache_creation_input_tokens:100,
   cache_creation:{ephemeral_5m_input_tokens:50,ephemeral_1h_input_tokens:50},
})
const anthropic = billingCall('custom','claude-sonnet-4-6',time('12:52'),time('12:52'),anthropicUsage,{base:'https://api.anthropic.com/v1'})
assert.equal(quiet.price.upperRates,undefined)
assert.equal(peak.price.rates.output,8)
assert.equal(peak.price.upperRates,undefined)
assert.equal(billingTotal([quiet]).min,.001489)
assert.equal(billingTotal([peak]).max,.002978)
assert.equal(billingTotal([pro]).min,.0051675)
assert.equal(amountFor(100,2),.000002)
const multi = billingTotal([openai,quiet,anthropic])
assert.deepEqual(Object.keys(multi.byCurrency).sort(),['CNY','USD'])
assert.equal(multi.byCurrency.USD.min,.00451875)
assert.deepEqual(costBreakdown(tokensForBilling(anthropic.usage),anthropic.price).lines.map(x=>x.name), ['cacheHit','cacheMiss','write5m','write1h','output'])
assert.equal(billingTotal([billingCall('custom','deepseek-flash',time('12:52'),time('12:52'),usage,{base:'https://example.org/v1'})]).known,1)
assert.equal(billingTotal([{...quiet,usage:undefined}]).tokens,undefined)
assert.equal(billingTotal([quiet],true).partial,true)
assert.equal(tokensForBilling({...usage,output_tokens:-1}),undefined)
const qwen=billingCall('custom','qwen3.6-flash',time('12:52'),time('12:52'),{...usage,input_tokens:300000},{base:'https://dashscope.aliyuncs.com/compatible-mode/v1'})
assert.equal(qwen.price.rates.cacheMiss,4.8)
assert.equal(billingCall('custom','qwen3.6-flash',time('12:52'),time('12:52'),usage,{base:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'}).price,undefined)
assert.equal(billingCall('custom','gpt-5-mini',time('12:52'),time('12:52'),usage,{base:'https://api.openai.com.evil.test/v1'}).price.referenceOnly,true)
assert.equal(billingCall('custom','gpt-5-mini',time('12:52'),time('12:52'),usage,{base:'https://api.openai.com/v1',tier:'flex'}).price,undefined)
const normalized=normalizeBillingUsage('responses',{input_tokens:100,output_tokens:40,input_tokens_details:{cached_tokens:10},output_tokens_details:{reasoning_tokens:20}})
assert.equal(normalized.output_tokens,40)
assert.equal(normalized.billing_reasoning_tokens,20)
assert.equal(tokensForBilling(normalized).total,140)
const gemini=normalizeBillingUsage('completions',{promptTokenCount:100,candidatesTokenCount:40,thoughtsTokenCount:20})
assert.equal(gemini.output_tokens,60)
const ambiguous=normalizeBillingUsage('completions',{prompt_tokens:12,completion_tokens:10})
assert.equal(ambiguous.billing_cache_split_known,false)
assert.equal(billingTotal([{...openai,usage:ambiguous}]).known,0)
assert.equal(billingTotal([{...openai,usage:ambiguous}]).tokens,22)
const md=['# Pricing','## Standard','| Model | Input | Output | Cached input |','| --- | --- | --- | --- |','| gpt-5-mini | $0.25 | $2 | $0.025 |','## Batch','| Model | Input | Output | Cached input |','| gpt-5-mini | $0.125 | $1 | $0.0125 |'].join('\n')
assert.equal(parseOfficialRates('openai',md,'gpt-5-mini').cacheMiss,.25)
const row=(id,completion='0.000002',cacheRead='0.0000001')=>({
  id,pricing:{prompt:'0.000001',completion,input_cache_read:cacheRead},
})
const quote=JSON.stringify({data:[
  row('openai/gpt-5-mini'),
  row('deepseek/deepseek-v4.1-flash-1017'),
  row('catalog/unlisted-model'),
  row('alpha/same-name'),row('beta/same-name','0.000004'),
  row('alpha/same-cache-name'),row('beta/same-cache-name','0.000002','0.0000002'),
  row('beta/same-rates'),row('alpha/same-rates'),
  row('catalog/unlisted-model:free','0'),
]})
assert.equal(parseRouterRates(quote)['openai/gpt-5-mini'].output,2)
const calls=[]
globalThis.localStorage={getItem:k=>k.endsWith('openai')?JSON.stringify({fetched:Date.now()-301000,rows:{'gpt-5-mini':{cacheMiss:.25,cacheHit:.025,output:2}}}):null,setItem(){}}
globalThis.document={visibilityState:'visible'}
globalThis.window={webkit:{messageHandlers:{seekDeck:{postMessage:async ({source})=>{
  calls.push(source)
  if (source==='openrouter') return quote
  throw Error('offline')
}}}}}
prepareBillingPricing('custom','gpt-5-mini',{base:'https://api.openai.com/v1'})
await new Promise(resolve=>setTimeout(resolve,30))
const retrieved = getPriceSnapshots('custom','gpt-5-mini',time('12:52'),time('12:52'),usage,{base:'https://api.openai.com/v1'})
assert.deepEqual(calls,['openai','openrouter'])
assert.equal(retrieved.officialPrice,undefined)
assert.equal(retrieved.channelQuote.rates.output,2)
assert.deepEqual(billingTotal([{...openai,channelQuote:retrieved.channelQuote}]).byCurrency,billingTotal([openai]).byCurrency)
const prices=(id,base='https://proxy.example/v1',mode='custom')=>
  getPriceSnapshots(mode,id,time('12:52'),time('12:52'),usage,{base})
const prefixedOfficial=prices('  Proxy/Region/DeepSeek-V4.1-Flash-1017  ')
assert.equal(prefixedOfficial.officialPrice.model,'deepseek-flash')
assert.equal(prefixedOfficial.officialPrice.referenceOnly,true)
assert.equal(prefixedOfficial.channelQuote.model,'deepseek/deepseek-v4.1-flash-1017')
assert.equal(prices('gateway/deepseek-flash','https://api.deepseek.com','official').officialPrice.currencyUnverified,true)
assert.equal(prices('gateway/gpt-5-mini','https://api.openai.com/v1').channelQuote.model,'openai/gpt-5-mini')
assert.equal(prices('Gateway/Group/Unlisted-Model').channelQuote.model,'catalog/unlisted-model')
assert.equal(prices('unlisted-model','https://openrouter.ai/api/v1').channelQuote.model,'catalog/unlisted-model')
assert.equal(prices('proxy/unlisted-model:free').channelQuote.rates.output,0)
assert.equal(prices('proxy/group/same-name').channelQuote,undefined)
assert.equal(prices('proxy/same-cache-name').channelQuote,undefined)
assert.equal(prices('beta/same-name').channelQuote.rates.output,4)
assert.equal(prices('proxy/same-rates').channelQuote.model,'alpha/same-rates')
assert.equal(prices('proxy/unlisted-model-extended').channelQuote,undefined)
assert.equal(prices('proxy//unlisted-model').channelQuote,undefined)
const request=billingCall('custom','proxy/group/unlisted-model',time('12:52'),time('12:52'),usage)
assert.equal(request.model,'proxy/group/unlisted-model')
assert.deepEqual(billingTotal([request]).byCurrency,{})
console.log('PASS pricing ID: exact qualified ID, multi-prefix official and OpenRouter leaf, cache/output rate conflicts, suffix variants, untouched request ID and separate reference')
console.log('PASS pricing: USD/CNY, stable snapshots, model/region/tier checks, independent OpenRouter fallback despite official cache, cache/reasoning usage')

const {createBillingFormat}=await import(pathToFileURL(join(process.argv[2], 'utils/billingFormat.js')).href)
const shown=createBillingFormat('zh-CN')
assert.equal(shown.money(.001489,'CNY'),'¥0.0015')
assert.equal(shown.money(.0000001,'CNY'),'<¥0.0001')
assert.equal(shown.money(.00009999,'USD'),'<US$0.0001')
assert.equal(shown.money(.0001,'USD'),'US$0.0001')
assert.equal(shown.money(12.3456789,'USD'),'US$12.3457')
assert.equal(shown.money(0,'CNY'),'¥0')
assert.equal(shown.money(-0,'USD'),'US$0')
assert.equal(shown.range(.0000001,.00009,'USD'),'<US$0.0001')
assert.equal(shown.range(0,.000015,'USD'),'US$0–<US$0.0001')
assert.equal(shown.percent(.00123456789),'0.1235%')
assert.equal(shown.percent(.0000001),'<0.0001%')
assert.equal(shown.percent(0),'0%')
assert.equal(createBillingFormat('de-DE').money(.000001,'USD'),'<US$0,0001')
assert.equal(billingTotal([quiet]).min,.001489)
console.log('PASS four decimals: rounding, nonzero tiny values, actual zero, percentages, USD/CNY and unchanged stored precision')

const approvedWallet = {kind:'deepseek',status:'available',scope:'provider',balances:[{currency:'USD',total:0}]}
assert.equal(readBillingCurrency(approvedWallet),'USD')
assert.equal(readBillingCurrency({...approvedWallet,balances:[{currency:'USD'},{currency:'CNY'}]}),undefined)
assert.equal(readBillingCurrency({...approvedWallet,stale:true}),undefined)
assert.equal(readBillingCurrency({...approvedWallet,scope:'gateway-key'}),undefined)
const holiday=Date.parse('2027-02-05T09:30:00+08:00')
const holidayCall=billingCall('official','deepseek-flash',holiday,holiday,usage,{currency:'USD'})
assert.equal(holidayCall.price.currency,'USD')
assert.equal(holidayCall.price.rates.output,.60)
assert.equal(holidayCall.price.rates.cacheHit,.003)
assert.equal(holidayCall.alternatePrice.currency,'CNY')
assert.equal(billingTotal([holidayCall]).byCurrency.CNY,undefined)
const acrossWindow=billingCall('official','deepseek-flash',time('11:55'),time('14:05'),usage,CNY)
assert.deepEqual([acrossWindow.price.rates.output,acrossWindow.price.upperRates.output],[4,8])
const unknownWallet=billingCall('official','deepseek-flash',holiday,holiday,usage)
assert.equal(unknownWallet.price.currencyUnverified,true)
assert.deepEqual(billingTotal([unknownWallet]).byCurrency,{})
const deepSeekRows=(header,off,peak,hit,miss,output,values)=>[[
  [header,'deepseek-flash(1)','deepseek-v4-pro'],
  [hit,off,values[0],values[1]],[peak,values[2],values[3]],
  [miss,off,values[4],values[5]],[peak,values[6],values[7]],
  [output,off,values[8],values[9]],[peak,values[10],values[11]],
]]
const dollars=deepSeekRows('MODEL','OFF-PEAK','PEAK','1M INPUT TOKENS (CACHE HIT)','1M INPUT TOKENS (CACHE MISS)','1M OUTPUT TOKENS',
  ['$0.003','$0.022','$0.006','$0.044','$0.15','$0.66','$0.30','$1.32','$0.60','$1.98','$1.20','$3.96'])
const yuan=deepSeekRows('模型','空闲时段','高峰时段','百万tokens输入（缓存命中）','百万tokens输入（缓存未命中）','百万tokens输出',
  ['0.02元','0.15元','0.04元','0.30元','1元','4.5元','2元','9.0元','4元','13.5元','8元','27.0元'])
assert.equal(parseOfficialRates('deepseek','','deepseek-v4-pro',dollars,'USD').cacheMiss,.66)
assert.equal(parseOfficialRates('deepseek','','deepseek-flash',yuan).cacheHit,.02)
assert.equal(parseOfficialRates('deepseek','','deepseek-flash',dollars),undefined)
const changedMarkup=structuredClone(dollars)
changedMarkup[0][1][0]='UNRECOGNIZED'
assert.equal(parseOfficialRates('deepseek','','deepseek-flash',changedMarkup,'USD'),undefined)
const originalClock=Date.now
const gatewayClock=time('12:52')
let mockClock=gatewayClock
Date.now=()=>mockClock
const gatewayOpts={kind:'magpie',connectionId:'magpie',base:'https://gateway.example/v1',epoch:'a'}
const gatewayRows=[
  {id:'relay/Exact-1',gatewayPricing:{prompt:'1e-6',completion:'2e-6',input_cache_read:'0'}},
  {id:'other/Exact-1',gatewayPricing:{prompt:'3e-6',completion:'4e-6'}},
  {id:'relay/no-price'},
  {id:'codex/gpt-6.2-sol',gatewayPricing:{prompt:0.000001,completion:0.000004,input_cache_read:0}},
  {id:'relay/missing-output',gatewayPricing:{prompt:0.000001}},
  {id:'relay/boolean',gatewayPricing:{prompt:true,completion:0.000004}},
  {id:'relay/negative',gatewayPricing:{prompt:-0.000001,completion:0.000004}},
  {id:'relay/infinite',gatewayPricing:{prompt:Infinity,completion:0.000004}},
  {id:'relay/underflow',gatewayPricing:{prompt:'1e-9999',completion:'2e-6'}},
  {id:'relay/no-cache',gatewayPricing:{prompt:'1e-6',completion:'2e-6'}},
  {id:'gateway-group',gatewayPricing:{prompt:'0',completion:'0'}},
]
const parsedGateway=parseMagpieRates(gatewayRows)
assert.equal(parsedGateway['relay/Exact-1'].cacheHit,0)
assert.equal(parsedGateway['relay/Exact-1'].cacheWrite,undefined)
assert.equal(parsedGateway['gateway-group'],undefined)
assert.equal(parsedGateway['codex/gpt-6.2-sol'].cacheMiss,1)
assert.equal(parsedGateway['codex/gpt-6.2-sol'].output,4)
assert.equal(parsedGateway['codex/gpt-6.2-sol'].cacheHit,0)
for(const id of ['relay/missing-output','relay/boolean','relay/negative','relay/infinite','relay/underflow']){
  assert.equal(parsedGateway[id],undefined)
}
assert.equal(parseMagpieRates([...gatewayRows,gatewayRows[0]])['relay/Exact-1'],undefined)
const observed=[]
window.webkit.messageHandlers.seekDeck.postMessage=async msg=>{
  observed.push(msg)
  if(msg.op==='modelConnectionCatalog')return {models:gatewayRows}
  if(msg.op==='providerBudget')return approvedWallet
  throw Error('offline')
}
mockClock=gatewayClock-25
const coldStart=mockClock
const cold=captureBillingPricing('custom','relay/Exact-1',coldStart,gatewayOpts)
const coldSol=captureBillingPricing('custom','codex/gpt-6.2-sol',coldStart,gatewayOpts)
const solUsage={...usage,input_tokens:7500,output_tokens:500}
const beforeCatalog=coldSol(solUsage,coldStart,'gpt-6.2-sol')
assert.equal(beforeCatalog.price,undefined)
assert.ok(cold.ready)
assert.ok(coldSol.ready)
prepareBillingPricing('official','deepseek-flash',{connectionId:'deepseek',epoch:'a'})
mockClock=gatewayClock
await Promise.all([cold.ready,coldSol.ready])
await new Promise(resolve=>setTimeout(resolve,30))
assert.equal(cold(usage).price.rates.cacheMiss,1)
const coldBilled=coldSol(solUsage,mockClock,'gpt-6.2-sol')
assert.equal(coldBilled.model,'gpt-6.2-sol')
assert.equal(coldBilled.price.model,'codex/gpt-6.2-sol')
assert.equal(coldBilled.price.source,'magpie')
assert.equal(coldBilled.price.retrieved,gatewayClock)
assert.equal(billingTotal([coldBilled]).tokens,8000)
assert.equal(billingTotal([coldBilled]).byCurrency.USD.min,.0095)
assert.equal(coldSol(solUsage,coldStart,'gpt-6.2-sol').price,undefined)
assert.equal(beforeCatalog.price,undefined)
assert.equal(getPriceSnapshots('custom','codex/gpt-6.2-sol',coldStart,gatewayClock,solUsage,gatewayOpts).officialPrice,undefined)
assert.equal(coldSol(solUsage,mockClock,'gpt-6.2-sol',false).price,undefined)
assert.equal(coldSol(solUsage,mockClock,'Exact-1').price,undefined)
assert.equal(coldSol(solUsage,mockClock,'gpt-6.2-sol-extra').price,undefined)
assert.equal(coldSol(solUsage,mockClock,'unpriced/gpt-6.2-sol').price,undefined)
assert.equal(coldSol(solUsage,mockClock,'gpt-5-mini').channelQuote,undefined)
const capture=captureBillingPricing('custom','relay/Exact-1',time('12:52'),gatewayOpts)
const billed=capture(usage,time('12:53'),'relay/Exact-1')
assert.equal(billed.price.source,'magpie')
assert.equal(billed.price.rates.cacheMiss,1)
assert.equal(billed.channelQuote,undefined)
mockClock=gatewayClock+700_000
assert.equal(capture(usage,mockClock,'relay/Exact-1').price.rates.cacheMiss,1)
assert.equal(getPriceSnapshots('custom','relay/Exact-1',mockClock,mockClock,usage,gatewayOpts).officialPrice,undefined)
mockClock=gatewayClock
assert.equal(capture(usage,time('12:53'),'relay/Exact-1',false).price,undefined)
assert.equal(capture(usage,time('12:53'),'other/Exact-1').price.rates.cacheMiss,3)
assert.equal(capture(usage,time('12:53'),'Relay/Exact-1').price,undefined)
const requestedAlias=capture(usage,time('12:53'),'Exact-1')
assert.equal(requestedAlias.price.model,'relay/Exact-1')
assert.equal(requestedAlias.price.rates.cacheMiss,1)
assert.equal(requestedAlias.model,'Exact-1')
assert.equal(capture(usage,time('12:53'),'exact-1').price,undefined)
const bareAmbiguous=captureBillingPricing('custom','Exact-1',gatewayClock,gatewayOpts)
assert.equal(bareAmbiguous(usage,mockClock,'Exact-1').price,undefined)
const bareUnique=captureBillingPricing('custom','gpt-6.2-sol',gatewayClock,gatewayOpts)
assert.equal(bareUnique(solUsage,mockClock,'gpt-6.2-sol').price,undefined)
const missingRoute=captureBillingPricing('custom','missing/gpt-6.2-sol',gatewayClock,gatewayOpts)
assert.equal(missingRoute(solUsage,mockClock,'gpt-6.2-sol').price,undefined)
const unpricedRoute=captureBillingPricing('custom','relay/missing-output',gatewayClock,gatewayOpts)
assert.equal(unpricedRoute(usage,mockClock,'missing-output').price,undefined)
const noCache=captureBillingPricing('custom','relay/no-cache',gatewayClock,gatewayOpts)
assert.equal(billingTotal([noCache({...usage,cache_read_input_tokens:4},mockClock,'no-cache')]).known,0)
assert.equal(capture({...usage,billing_standard_text:false},mockClock,'Exact-1').price,undefined)
assert.equal(capture({...usage,billing_service_tier:'priority'},mockClock,'Exact-1').price,undefined)
assert.equal(capture(usage,time('12:53'),'gateway-group').price,undefined)
assert.equal(capture(usage,time('12:53'),'rogue/gpt-5-mini').channelQuote,undefined)
assert.equal(billingTotal([billed]).byCurrency.USD.min,.000801)
assert.equal(getPriceSnapshots('custom','relay/Exact-1',time('12:52'),time('12:53'),usage,{...gatewayOpts,epoch:'b'}).officialPrice,undefined)
assert.equal(observed.filter(x=>x.pricingOnly).length,1)
assert.equal(observed.find(x=>x.pricingOnly).epoch,'a')
assert.ok(observed.some(x=>x.op==='providerBudget'&&x.connectionId==='deepseek'))
for(const other of [
  {...gatewayOpts,connectionId:'other'},
  {...gatewayOpts,base:'https://other.example/v1'},
  {...gatewayOpts,epoch:'b'},
  {...gatewayOpts,epoch:undefined},
  {...gatewayOpts,epoch:123},
]){
  const isolated=getPriceSnapshots('custom','gpt-6.2-sol',gatewayClock,gatewayClock,solUsage,other)
  assert.equal(isolated.officialPrice,undefined)
  assert.equal(isolated.channelQuote,undefined)
}
const mutableOptions={...gatewayOpts}
const pinned=captureBillingPricing('custom','codex/gpt-6.2-sol',gatewayClock,mutableOptions)
mutableOptions.epoch='b'
mutableOptions.base='https://other.example/v1'
assert.equal(pinned(solUsage,gatewayClock,'gpt-6.2-sol').price.rates.output,4)
mockClock=gatewayClock+100
let resolveOld
const pendingOld=new Promise(resolve=>{resolveOld=resolve})
window.webkit.messageHandlers.seekDeck.postMessage=async msg=>{
  observed.push(msg)
  if(msg.op!=='modelConnectionCatalog'||!msg.pricingOnly)throw Error('offline')
  if(msg.epoch==='old')return pendingOld
  if(msg.epoch==='new')return {models:[
    {id:'codex/gpt-6.2-sol',gatewayPricing:{prompt:'2e-6',completion:'8e-6'}},
  ]}
  throw Error('unexpected account')
}
const oldOptions={...gatewayOpts,epoch:'old'}
const newOptions={...gatewayOpts,epoch:'new'}
const oldCapture=captureBillingPricing('custom','codex/gpt-6.2-sol',mockClock,oldOptions)
await Promise.resolve()
const newCapture=captureBillingPricing('custom','codex/gpt-6.2-sol',mockClock,newOptions)
await newCapture.ready
resolveOld({models:gatewayRows})
await oldCapture.ready
assert.equal(oldCapture(solUsage,mockClock,'gpt-6.2-sol').price,undefined)
assert.equal(newCapture(solUsage,mockClock,'gpt-6.2-sol').price.rates.output,8)
assert.equal(getPriceSnapshots('custom','codex/gpt-6.2-sol',mockClock,mockClock,solUsage,oldOptions).officialPrice,undefined)
assert.equal(pinned(solUsage,mockClock,'gpt-6.2-sol').price.rates.output,4)
assert.equal(coldSol(solUsage,mockClock,'gpt-6.2-sol').price.rates.output,4)
assert.equal(coldBilled.price.rates.output,4)
assert.equal(beforeCatalog.price,undefined)
mockClock=gatewayClock
const billingAccount=getPriceSnapshots('official','deepseek-flash',time('12:52'),time('12:53'),usage,{connectionId:'deepseek',epoch:'a'})
assert.equal(billingAccount.officialPrice.currency,'USD')
assert.equal(billingAccount.officialPrice.currencyUnverified,undefined)
assert.equal(getPriceSnapshots('official','deepseek-flash',time('12:52'),time('12:53'),usage,{connectionId:'deepseek',epoch:'b'}).officialPrice.currencyUnverified,true)
Date.now=originalClock
const {validateBillingHistory}=await import(file('billingHistory'))
const saved=validateBillingHistory([{...billed,purpose:'prompt-assistance',price:{...billed.price,url:'javascript:alert(1)'}},holidayCall,unknownWallet])
assert.equal(saved[0].purpose,'prompt-assistance')
const title={...billed,purpose:'title'}
assert.deepEqual(retainTitleBilling([title],[quiet]),[quiet,title])
assert.deepEqual(retainTitleBilling([title],[quiet,title]),[quiet,title])
assert.deepEqual(retainTitleBilling([quiet],[peak]),[peak])
assert.equal(validateBillingHistory([title])[0].purpose,'title')
assert.match(saved[0].price.url,/^https:\/\/usemagpie\.ai/)
assert.equal(saved[1].alternatePrice.rates.output,4)
assert.equal(saved[2].price.currencyUnverified,true)
assert.equal(billingTotal(saved).known,2)
console.log('PASS unified billing: exact credential-scoped Magpie and no substitution; official CNY/USD and account verification; Beijing peak crossing and holiday; validated historic snapshots')
