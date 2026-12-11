import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const file = name => pathToFileURL(join(process.argv[2], 'services', 'chat', name + '.js')).href
const { amountFor, billingCall, billingTotal, costBreakdown, tokensForBilling } = await import(file('billing'))
const { normalizeBillingUsage } = await import(file('billingUsage'))
const { parseOfficialRates, parseRouterRates, getPriceSnapshots, prepareBillingPricing } = await import(file('pricingCatalog'))
const time = h => Date.parse('2026-12-08T' + h + ':00+08:00')
const usage = {input_tokens:113,output_tokens:344,cache_read_input_tokens:0,cache_creation_input_tokens:0}
const quiet = billingCall('official','deepseek-flash',time('12:52'),time('12:52'),usage)
const peak = billingCall('official','deepseek-v4.1-flash-1017',time('09:01'),time('09:02'),usage)
const pro = billingCall('official','deepseek-v4-pro',time('18:00'),time('18:01'),{...usage,cache_read_input_tokens:100})
const openai = billingCall('custom','gpt-5-mini',time('12:52'),time('12:52'),usage,{base:'https://api.openai.com/v1'})
const anthropicUsage = normalizeBillingUsage('messages',{
   input_tokens:100,output_tokens:200,cache_read_input_tokens:50,cache_creation_input_tokens:100,
   cache_creation:{ephemeral_5m_input_tokens:50,ephemeral_1h_input_tokens:50},
})
const anthropic = billingCall('custom','claude-sonnet-4-6',time('12:52'),time('12:52'),anthropicUsage,{base:'https://api.anthropic.com/v1'})
assert.equal(quiet.price.upperRates,undefined)
assert.equal(peak.price.upperRates.output,8)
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
assert.equal(prices('gateway/deepseek-flash','https://api.deepseek.com','official').officialPrice.referenceOnly,false)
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
