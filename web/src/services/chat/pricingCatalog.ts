import type { BillingUsage } from './billingUsage.js'

export const pricingLinks = {
  deepseek: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/',
  openai: 'https://developers.openai.com/api/docs/pricing',
  anthropic: 'https://platform.claude.com/docs/en/about-claude/pricing',
  gemini: 'https://ai.google.dev/gemini-api/docs/pricing',
  minimax: 'https://platform.minimax.io/docs/pricing/overview',
  glm: 'https://docs.z.ai/guides/overview/pricing',
  qwen: 'https://help.aliyun.com/zh/model-studio/qwen3-6-flash',
  openrouter: 'https://openrouter.ai/models',
} as const
export const deepSeekUSD = 'https://api-docs.deepseek.com/quick_start/pricing/'
export const magpiePricingSource = 'https://usemagpie.ai/docs/usage#where-a-price-comes-from'
const endpoints = { ...pricingLinks, 'deepseek-usd':deepSeekUSD, openai: pricingLinks.openai + '.md',
  gemini: pricingLinks.gemini + '.md', openrouter: 'https://openrouter.ai/api/v1/models' }
export type PricingSource = keyof typeof pricingLinks
export type OfficialPricingSource = Exclude<PricingSource, 'openrouter'>
export type BillingCurrency = 'CNY' | 'USD'
export type PricingOptions = { base?: string; provider?: string; region?: string; tier?: string; currency?:BillingCurrency;
  kind?:'official'|'custom'|'magpie'; connectionId?:string; epoch?:string|number }
export type UnitRates = { cacheMiss: number; cacheHit?: number; cacheWrite?: number; cacheWriteLong?: number; output: number }
export type PriceSnapshot = {
  source: PricingSource|'magpie'; url: string; checked: string; retrieved?: number
  currency: BillingCurrency; model: string; region: string; tier: string
  rates: UnitRates; upperRates?: UnitRates; context?: number
  referenceOnly?: boolean; currencyUnverified?:boolean; origin: 'builtin' | 'live'
}
type OfficialRow = { model: string; label: string; rates: UnitRates; context?: number }
const rate = (cacheMiss: number, cacheHit: number | undefined, output: number, cacheWrite?: number, cacheWriteLong?: number): UnitRates =>
  ({ cacheMiss, cacheHit, output, cacheWrite, cacheWriteLong })
const table = (records: [string, string, UnitRates, number?][]): OfficialRow[] =>
  records.map(([model, label, rates, context]) => ({ model, label, rates, context }))
const bundled: Record<OfficialPricingSource, OfficialRow[]> = {
  deepseek: table([
    ['deepseek-flash', 'DeepSeek Flash', rate(1, .02, 4), 1_000_000],
    ['deepseek-v4-pro', 'DeepSeek V4 Pro', rate(4.5, .15, 13.5), 1_000_000],
  ]),
  openai: table([
    ['gpt-5.4-mini', 'gpt-5.4-mini', rate(.75, .075, 4.5)], ['gpt-5.4-nano', 'gpt-5.4-nano', rate(.20, .02, 1.25)],
    ['gpt-5.2', 'gpt-5.2', rate(1.75, .175, 14)], ['gpt-5.1', 'gpt-5.1', rate(1.25, .125, 10)],
    ['gpt-5', 'gpt-5', rate(1.25, .125, 10)], ['gpt-5-mini', 'gpt-5-mini', rate(.25, .025, 2)],
    ['gpt-5-nano', 'gpt-5-nano', rate(.05, .005, .40)], ['gpt-4.1', 'gpt-4.1', rate(2, .50, 8)],
  ]),
  anthropic: table([
    ['claude-opus-5-5', 'Claude Opus 5.5', rate(4, .20, 20, 5, 8)], ['claude-sonnet-5-5', 'Claude Sonnet 5.5', rate(2, .10, 10, 2.5, 4)],
    ['claude-opus-4-8', 'Claude Opus 4.8', rate(5, .50, 25, 6.25, 10)], ['claude-opus-4-7', 'Claude Opus 4.7', rate(5, .50, 25, 6.25, 10)],
    ['claude-opus-4-6', 'Claude Opus 4.6', rate(5, .50, 25, 6.25, 10)], ['claude-sonnet-4-6', 'Claude Sonnet 4.6', rate(3, .30, 15, 3.75, 6)],
    ['claude-haiku-4-5', 'Claude Haiku 4.5', rate(1, .10, 5, 1.25, 2)], ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5', rate(1, .10, 5, 1.25, 2)],
  ]),
  gemini: table([['gemini-2.5-flash', 'Gemini 2.5 Flash', rate(.30, .03, 2.50), 1_000_000]]),
  minimax: table([['minimax-m4', 'MiniMax-M4', rate(.80, .05, 3.10)], ['minimax-m3.1-flash', 'MiniMax-M3.1-Flash', rate(.15, .015, .60)]]),
  glm: table([
    ['glm-5.4', 'GLM-5.4', rate(1.4, .26, 4.4)], ['glm-5.3', 'GLM-5.3', rate(1.4, .26, 4.4)], ['glm-5.3-flash', 'GLM-5.3-Flash', rate(.15, .03, .50)],
    ['glm-5.2', 'GLM-5.2', rate(1.4, .26, 4.4)], ['glm-5.1', 'GLM-5.1', rate(1.4, .26, 4.4)], ['glm-5', 'GLM-5', rate(1, .20, 3.2)],
    ['glm-4.7', 'GLM-4.7', rate(.60, .11, 2.20)],
  ]),
  qwen: table([['qwen3.6-flash', 'qwen3.6-flash', rate(1.2, .12, 7.2, 1.5), 1_000_000]]),
}
const clean = (text: string) => text.replace(/[\u00A0\u200B-\u200D]/g, ' ').replace(/\s+/g, ' ').trim()
const parsePrice = (value?: string, usdOnly = true): number | undefined => {
  const m = value && (usdOnly ? /^\$\s*(\d+(?:\.\d+)?)(?:\s*\/\s*MTok)?$/ : /^(\d+(?:\.\d+)?)\s*(?:元)?$/).exec(clean(value))
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) && n >= 0 && n <= 100_000 ? n : undefined
}
const rateOf = (r: string[], ii: number, oo: number, hh: number, ss?: number, ll?: number): UnitRates | undefined => {
  const i = parsePrice(r[ii]), o = parsePrice(r[oo]), h = parsePrice(r[hh])
  const s = ss === undefined ? undefined : parsePrice(r[ss]), l = ll === undefined ? undefined : parsePrice(r[ll])
  if (i === undefined || o === undefined || (h === undefined && r[hh] !== '-')) return
  if ((ss !== undefined && s === undefined) || (ll !== undefined && l === undefined)) return
  return rate(i,h,o,s,l)
}
const mdRows = (raw: string) => raw.split(/\r?\n/).filter(line => line.trimStart().startsWith('|'))
  .map(line => line.trim().replace(/^\||\|$/g, '').split('|').map(x => clean(x.replace(/\x60/g, ''))))
const tables = (raw: string): string[][][] => {
  if (typeof DOMParser === 'undefined') return []
  const safe = raw.replace(/<(script|style|iframe|noscript|template)[\s\S]*?<\/\1\s*>/gi,'')
    .replace(/<(?:img|source|link|audio|video|embed|object|iframe)\b[^>]*>/gi,'')
  const doc = new DOMParser().parseFromString(safe, 'text/html')
  return Array.from(doc.querySelectorAll('table'), t => Array.from(t.querySelectorAll('tr'), tr =>
    Array.from(tr.querySelectorAll('th,td'), cell => clean(cell.textContent ?? ''))))
}
const qwenDocument=(raw:string):string => {
  // Alibaba serves the article within a JSON string in the SSR payload.
  // Extract exactly that string and decode it as inert data, never as script.
  const content=/"docTitle"\s*:\s*"qwen3\.6-flash"[\s\S]{0,1000}?"content"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(raw)?.[1]
  if (!content) return raw
  try {
    const value:unknown=JSON.parse(content)
    if (typeof value==='string' && value.startsWith('<div')) return value
  } catch {}
  return raw
}
export const parseOfficialRates = (source: OfficialPricingSource, raw: string, model: string, parsedTables?: string[][][], currency:BillingCurrency='CNY'): UnitRates | undefined => {
  const lookupModel = source==='qwen' ? model.split('|')[0] : model
  const entry = bundled[source].find(x=>x.model===lookupModel)
  if (!entry && source!=='openai') return
  if (source === 'openai') {
    const standard = raw.split(/^#{2,5}\s+Standard(?: pricing)?(?:\s|$)/mi)[1]?.split(/^#{2,5}\s+/m)[0]
    const rows = mdRows(standard ?? '')
    const matches = rows.filter(r => r.length===4 && r[0]?.toLowerCase()===model)
    if (matches.length===1 && rows.some(r => /^model input output cached input$/i.test(r.join(' ')))) return rateOf(matches[0]!,1,2,3)
    // The exact legacy Standard four-column rows have no parallel Batch/Flex
    // values in markdown above the first non-model section. Reject duplicates.
    const top = mdRows(raw.split(/^##?\s+(?:Tool|Audio|Streaming|Fine-tuning)/mi)[0] ?? '')
    const legacy = top.filter(r => r.length===4 && r[0]?.toLowerCase()===model)
    if (legacy.length===1 && top.some(r => /^model input output cached input$/i.test(r.join(' ')))) return rateOf(legacy[0]!,1,2,3)
    return
  }
  if (source === 'gemini') {
    const part = raw.split(/^##\s+Gemini 2\.5 Flash(?:\s+\{[^\n]*)?$/m)[1]?.split(/^##\s/m)[0]
    const standard = part?.split(/^###\s+Standard\s*$/m)[1]?.split(/^###\s/m)[0]
    if (!standard || !/Paid Tier, per 1M tokens in USD/i.test(standard)) return
    const lines = standard.split('\n')
    const linePrice = (prefix: string, modality: boolean) => {
      const at = lines.findIndex(x=>x.trim().startsWith('* '+prefix))
      if (at<0) return undefined
      const cell = lines[at+2]?.trim().replace(/^\*\s*/,'')
      return parsePrice(modality ? cell?.replace(/\s+\(text[^)]*\)$/i,'') : cell)
    }
    const i=linePrice('Input price',true), o=linePrice('Output price',false), h=linePrice('Context caching price',true)
    if (i!==undefined && o!==undefined && h!==undefined) return rate(i,h,o)
    return
  }
  const html=source==='qwen'?qwenDocument(raw):raw
  const pages = parsedTables ?? tables(html)
  if (source === 'deepseek') {
    const labels=currency==='USD'?['model','off-peak','peak']:['模型','空闲时段','高峰时段']
    for (const page of pages) {
      const normalize=(x:string)=>x.toLowerCase().replace(/\s/g,'')
      const header=page.find(r=>normalize(r[0]??'')===labels[0] && r.some(v=>/^deepseek-flash(?:\(?1\)?)?$/.test(normalize(v))))
      const col=header?.slice(-2).findIndex(v=>normalize(v)===model || model==='deepseek-flash' && /^deepseek-flash(?:\(?1\)?)?$/.test(normalize(v)))??-1
      if (col<0) continue
      const rows=page.filter(r=>r.some(v=>labels.slice(1).includes(normalize(v))))
      if (rows.length!==6 || rows.some((r,i)=>!r.some(v=>normalize(v)===labels[1+i%2]))) continue
      // Ensure values did not move between cache-hit, cache-miss and output
      // rows after a change to the official markup.
      const kinds=currency==='USD'?[/\(cache\s*hit\)/i,/\(cache\s*miss\)/i,/output\s+tokens/i]:[/缓存命中/,/缓存未命中/,/输出/]
      if (kinds.some((re,i)=>!re.test(rows[i*2]!.slice(0,-2).join(' ')))) continue
      const a=rows.map(r=>parsePrice(r.slice(-2)[col],currency==='USD'))
      if (a.some(n=>n===undefined)) continue
      if (a[1]!==a[0]!*2 || a[3]!==a[2]!*2 || a[5]!==a[4]!*2) continue
      return rate(a[2]!,a[0],a[4]!)
    }
    return
  }
  if (source === 'qwen') {
    // Restrict to the explicit Beijing section, not the neighboring Singapore
    // or other regions. Accept each exact bracket only if both labels are present.
    const withoutTags=html.replace(/<[^>]*>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>')
    const start=withoutTags.indexOf('华北2（北京）',withoutTags.indexOf('模型价格'))
    const end=withoutTags.indexOf('新加坡',start)
    if (start<0||end<=start) return
    const group=withoutTags.slice(start,end).replace(/\\s/g,'')
    if (!/输入(?:<=|≤)256k/i.test(group) || !/256k<输入(?:<=|≤)1m/i.test(group)) return
    const matches=pages.filter(rows=>rows[0]?.join(' ').includes('价格（元）') && rows.some(r=>r[0]==='显式缓存创建'))
    if (matches.length<2) return
    const rows=matches[model.endsWith('|long')?1:0]!
    const find=(key:string)=>parsePrice(rows.find(row=>row[0]===key && /每百万tokens/i.test(row[2]??''))?.[1],false)
    const i=find('输入'), h=find('显式缓存命中'), w=find('显式缓存创建'), o=find('输出')
    if (i!==undefined && h!==undefined && w!==undefined && o!==undefined) return rate(i,h,o,w)
    return
  }
  const label=entry?.label.toLowerCase()
  if (label===undefined) return undefined
  for (const rows of pages) {
    const head=rows[0]?.map(x=>x.toLowerCase()).join(' ') ?? ''
    if (source==='anthropic' && !/cache/.test(head)) continue
    if (source==='glm' && !/cached input.*output/.test(head)) continue
    if (source==='minimax' && !/input.*output.*caching read/.test(head)) continue
    const r=rows.find(r=>r[0]?.toLowerCase()===label || r[0]?.toLowerCase().startsWith(label+'for '))
    if (!r) continue
    if (source==='anthropic' && r.length===6) return rateOf(r,1,2,5,3,4)
    if (source==='glm' && r.length===5) return rateOf(r,1,4,2)
    if (source==='minimax' && r.length===4) return rateOf(r,1,2,3)
  }
  return undefined
}

const hostSource: Readonly<Record<string, { source: PricingSource; region: string }>> = {
  'api.deepseek.com': { source:'deepseek', region:'Global' },
  'api.openai.com': { source:'openai', region:'Global' },
  'api.anthropic.com': { source:'anthropic', region:'Global' },
  'generativelanguage.googleapis.com': { source:'gemini', region:'Global' },
  'api.minimax.io': { source:'minimax', region:'Global' },
  'api.z.ai': { source:'glm', region:'Global' },
  'dashscope.aliyuncs.com': { source:'qwen', region:'China (Beijing)' },
  'openrouter.ai': { source:'openrouter', region:'OpenRouter' },
}
const thirdOnly: Readonly<Record<string, OfficialPricingSource>> = {
  'api.minimaxi.com':'minimax', 'open.bigmodel.cn':'glm',
  'dashscope-intl.aliyuncs.com':'qwen', 'dashscope-us.aliyuncs.com':'qwen',
}
const aliases: Readonly<Record<string,string>> = {
  'deepseek-v4.1-flash-1017':'deepseek-flash', 'deepseek-v4-flash':'deepseek-flash',
  'deepseek-v4-flash-vision-exp':'deepseek-flash', 'deepseek-v4-pro-0813':'deepseek-v4-pro',
}
type Intent = { source: PricingSource; model: string; region: string; direct: boolean }
// Preserve the vendor-qualified ID for exact router matches. Only pricing
// uses the terminal segment: the upstream request keeps the configured ID.
const pricingID = (original:string):string|undefined => {
  const id=original.trim().toLowerCase()
  return id.length<=150 && /^[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/.test(id) ? id : undefined
}
const lastModelID = (id:string) => id.slice(id.lastIndexOf('/')+1)
const officialModelID = (id:string) => Object.hasOwn(aliases,id) ? aliases[id]! : id
export const pricingIntent = (mode: 'official' | 'custom' | 'unknown', original: string, opts?: PricingOptions): Intent | undefined => {
  const id=pricingID(original)
  if (!id) return
  const model=officialModelID(lastModelID(id))
  if (mode === 'official') return { source:'deepseek', model, region:'Global', direct:true }
  if (mode !== 'custom') return
  let host = ''
  try { const u = new URL(opts?.base ?? ''); if (u.protocol==='https:' && !u.username && !u.password && !u.port) host=u.hostname.toLowerCase() } catch {}
  const known = Object.hasOwn(hostSource,host) ? hostSource[host] : undefined
  if (known) return { ...known, model:known.source==='openrouter'?id:model, direct:true }
  // A different commercial region must not silently reuse another region's list price.
  const other = Object.hasOwn(thirdOnly,host) ? thirdOnly[host] : undefined
  if (other) return { source:other, model, region:'Unverified region', direct:false }
  const matches=(Object.keys(bundled) as OfficialPricingSource[]).filter(s=>bundled[s].some(row=>row.model===model))
  if (matches.length===1) return { source:matches[0]!, model, region:'Unverified provider', direct:false }
  if (matches.length===0 && /^(?:gpt-|o[134]-)[a-z0-9.\-]+$/.test(model)) return {source:'openai',model,region:'Unverified provider',direct:false}
  if (id.includes('/')) return { source:'openrouter', model:id, region:'OpenRouter', direct:false }
  return undefined
}
const deepSeekDollarRates:Readonly<Record<string,UnitRates>>=Object.assign(Object.create(null),{
  'deepseek-flash':rate(.15,.003,.60), 'deepseek-v4-pro':rate(.66,.022,1.98),
})
const checked='2026-12-08'
const fiveMinutes=300_000
const cacheKey='chat-demo:official-public-price:v1:'
type Store = { fetched: number; rows: Record<string,UnitRates> }
type FetchSource=PricingSource|'deepseek-usd'
const validRates=(r:UnitRates) => Object.values(r).every(n=>n===undefined || typeof n==='number' && Number.isFinite(n) && n>=0 && n<=100_000)
const loadCache=(src:FetchSource):Store|undefined=>{
  try {
    const raw=typeof localStorage==='undefined' ? null : localStorage.getItem(cacheKey+src)
    const value=raw ? JSON.parse(raw) as Store : undefined
    if (value && Number.isFinite(value.fetched) && value.fetched>0 && value.fetched<=Date.now()+fiveMinutes &&
        value.rows && typeof value.rows==='object' && Object.values(value.rows).every(r=>r && validRates(r) && typeof r.cacheMiss==='number' && typeof r.output==='number' )) return value
  } catch {}
  return undefined
}
const memory = new Map<FetchSource,Store>()
const failure = new Map<FetchSource,{ count:number; retryAt:number }>()
const flights = new Map<FetchSource,Promise<void>>()
const active = new Set<FetchSource>(['deepseek','deepseek-usd'])
const cache=(source:FetchSource) => memory.get(source) ?? loadCache(source)
type PricingState = { cache: (source:FetchSource)=>Store|undefined; hasFailure: (source:FetchSource)=>boolean;
  gateway?:(key:string)=>Store|undefined; wallet?:(key:string)=>BillingCurrency|undefined
  turnGateway?:(key:string,start:number,finish:number)=>Store|undefined
  ready?:Promise<void> }
const nowPricing:PricingState={cache,hasFailure:source=>failure.has(source),gateway:key=>gatewayPrices.get(key),wallet:walletCurrency}
export const freezePricing = (opts?:PricingOptions,start=Date.now()):PricingState => {
  const sources=Object.keys(endpoints) as FetchSource[]
  const records=new Map(sources.map(source=>[source,cache(source)]))
  const failed=new Set(failure.keys())
  const gateways=new Map(gatewayPrices)
  const wallet=lastWallet && Date.now()-lastWallet.at<2*fiveMinutes ? lastWallet:undefined
  const frozen:PricingState={
    cache:source=>records.get(source),hasFailure:source=>failed.has(source),
    gateway:key=>gateways.get(key),wallet:key=>wallet?.key===key?wallet?.currency:undefined,
  }
  const key=gatewayKey(opts)
  const flight=key ? gatewayFlights.get(key) : undefined
  if (key && flight && !freshGateway(gateways.get(key),start)) {
    frozen.ready=flight.then(snapshot=>{
      if (!snapshot || snapshot.fetched<start || snapshot.fetched-start>=2*fiveMinutes) return
      frozen.turnGateway=(account,when,finish)=>
        account===key && when===start && snapshot.fetched<=finish ? snapshot : undefined
    })
  }
  return frozen
}
let started=false
const bridge = () => (window as unknown as {webkit?: { messageHandlers?: {seekDeck?: {postMessage: (value:object)=>Promise<unknown>}}}}).webkit?.messageHandlers?.seekDeck
const getDocument=async(source:FetchSource) => {
  const handler=bridge()
  if (handler) {
    const value=await handler.postMessage({op:'publicPricing',source})
    if (typeof value!=='string' || value.length>6*1024*1024) throw new Error('Pricing unavailable')
    return value
  }
  const result=await fetch(endpoints[source],{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12_000)})
  if (!result.ok) throw new Error('Pricing unavailable')
  const value=await result.text()
  if (value.length>6*1024*1024) throw new Error('Pricing unavailable')
  return value
}
export const parseRouterRates = (raw:string): Record<string,UnitRates> => {
  const values = (JSON.parse(raw) as {data?:unknown}).data
  if (!Array.isArray(values)) return {}
  const rows:Record<string,UnitRates> = Object.create(null)
  for (const item of values) {
    if (!item || typeof item.id!=='string' || !/^[a-z0-9._-]+\/[a-z0-9._:-]+$/i.test(item.id) || !item.pricing) continue
    const {prompt,completion,input_cache_read,input_cache_write}=item.pricing
    const convert=(x:unknown) => typeof x==='string' && /^\d+(?:\.\d+)?(?:e-\d+)?$/i.test(x) && +x*1e6<=100_000 ? +x*1e6 : undefined
    const p=convert(prompt), c=convert(completion)
    if (p!==undefined && c!==undefined) rows[item.id.toLowerCase()]=rate(p,convert(input_cache_read),c,convert(input_cache_write))
  }
  return rows
}
const refresh=(source:FetchSource):Promise<void> => {
  if (typeof window==='undefined' || document.visibilityState==='hidden') return Promise.resolve()
  const running=flights.get(source)
  if (running) return running
  const old=cache(source), backoff=failure.get(source)
  if (old && !backoff && Date.now()-old.fetched<fiveMinutes) return Promise.resolve()
  if (backoff && Date.now()<backoff.retryAt) return Promise.resolve()
  const done=(async()=>{
    try {
      const raw=await getDocument(source)
      const rows:Record<string,UnitRates> = source==='openrouter' ? parseRouterRates(raw) : Object.create(null)
      const parsed = source==='openai'||source==='gemini'||source==='openrouter' ? undefined : tables(source==='qwen'?qwenDocument(raw):raw)
      if (source!=='openrouter') {
        const official=source==='deepseek-usd'?'deepseek':source
        for (const row of bundled[official]) {
          const rates=parseOfficialRates(official,raw,row.model,parsed,source==='deepseek-usd'?'USD':'CNY')
          if (rates && validRates(rates)) rows[row.model]=rates
        }
      }
      if (source==='openai') {
        const candidates=new Set(mdRows(raw).map(row=>row[0]??'')
          .filter(x=>/^(?:gpt-|o[134]-?)[a-z0-9.\-]+$/.test(x)))
        for (const model of candidates) {
          const prices=parseOfficialRates(source,raw,model,parsed)
          if (prices&&validRates(prices)) rows[model]=prices
        }
      }
      if (source==='qwen') {
        const long=parseOfficialRates(source,raw,'qwen3.6-flash|long',parsed)
        if (long && validRates(long)) rows['qwen3.6-flash|long']=long
      }
      if (!Object.keys(rows).length) throw new Error('No verified pricing rows')
      const value:Store={ fetched:Date.now(), rows }
      memory.set(source,value); failure.delete(source)
      try { localStorage.setItem(cacheKey+source,JSON.stringify(value)) } catch {}
    } catch {
      const count=(failure.get(source)?.count ?? 0)+1
      failure.set(source,{count,retryAt:Date.now()+fiveMinutes*Math.min(2**(count-1),12)})
      // A cache hit does not suppress a parallel current OpenRouter quote when
      // the official list is temporarily unavailable.
      if (source!=='openrouter' && source!=='deepseek' && source!=='deepseek-usd') void refresh('openrouter')
    }
  })().finally(()=>{flights.delete(source)})
  flights.set(source,done)
  return done
}
// Magpie emits OpenRouter-compatible numbers, but these come only from
// its credential-scoped /v1/models, not from the OpenRouter public catalog.
const gatewayPrices=new Map<string,Store>()
const gatewayFlights=new Map<string,Promise<Store|undefined>>()
const gatewayAttempt=new Map<string,number>()
const gatewaySelection=new Map<string,PricingOptions>()
const gatewayKey=(options?:PricingOptions) => options?.kind==='magpie' && options.connectionId &&
  options.connectionId.length<=128 && options.base &&
  typeof options.epoch==='string' && options.epoch.length>0
  ? JSON.stringify([options.connectionId,options.base,options.epoch]) : undefined
const freshGateway=(snapshot:Store|undefined,start:number):Store|undefined =>
  snapshot && start>=snapshot.fetched && start-snapshot.fetched<2*fiveMinutes ? snapshot : undefined
const exactGatewayModel=(id:string) => /^[A-Za-z0-9][A-Za-z0-9_.:+@-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.:+@-]*)+$/.test(id) && id.length<=160
export const parseMagpieRates=(models:unknown):Store['rows']=>{
  const rates:Store['rows']=Object.create(null)
  if (!Array.isArray(models)) return rates
  const seen=new Set<string>()
  const convert=(value:unknown):number|undefined => {
    if (typeof value==='string') {
      if (value.length>40 || !/^(?:0|[1-9]\d*)(?:\.\d+)?(?:e-\d+)?$/i.test(value)) return
      if (Number(value)===0 && /[1-9]/.test(value.split(/e/i)[0]!)) return
    } else if (typeof value!=='number') return
    const perToken=Number(value)
    if (!Number.isFinite(perToken) || perToken<0 || perToken>0.1) return
    return perToken*1e6
  }
  for (const row of models.slice(0,3000)) {
    if (!row || typeof row.id!=='string' || !exactGatewayModel(row.id)) continue
    const id=row.id
    if (seen.has(id)) {delete rates[id]; continue}
    seen.add(id)
    if (!row.gatewayPricing || typeof row.gatewayPricing!=='object') continue
    const {prompt,completion,input_cache_read,input_cache_write,input_cache_write_1h}=row.gatewayPricing
    const p=convert(prompt), o=convert(completion)
    if (p!==undefined && o!==undefined) rates[id]=rate(p,convert(input_cache_read),o,convert(input_cache_write),convert(input_cache_write_1h))
  }
  return rates
}
const gatewayRoute=(rows:Store['rows'],reported:string,requested:string):string|undefined=>{
  if (exactGatewayModel(reported)) {
    return Object.hasOwn(rows,reported) ? reported : undefined
  }
  if (!reported || reported.includes('/') || lastModelID(requested)!==reported) return
  if (requested.includes('/')) {
    return exactGatewayModel(requested) && Object.hasOwn(rows,requested) ? requested : undefined
  }
  // An unqualified request does not identify a provider route. Unpriced
  // sibling routes still exist, so uniqueness among priced rows proves nothing.
  return undefined
}
const refreshGateway=(opts:PricingOptions):void=>{
  const key=gatewayKey(opts)
  if (!key || typeof window==='undefined' || document.visibilityState==='hidden' || gatewayFlights.has(key)) return
  const attempted=gatewayAttempt.get(key)
  if (attempted!==undefined && Date.now()-attempted<fiveMinutes) return
  const native=bridge()
  if (!native) return
  for (const [prior,option] of gatewaySelection) {
    if (prior!==key && option.connectionId===opts.connectionId) {
      gatewaySelection.delete(prior)
      gatewayPrices.delete(prior)
      gatewayAttempt.delete(prior)
      gatewayFlights.delete(prior)
    }
  }
  if (!gatewaySelection.has(key) && gatewaySelection.size>=16) return
  const selection={...opts}
  gatewaySelection.set(key,selection)
  gatewayAttempt.set(key,Date.now())
  const flight=Promise.resolve().then(()=>{
    if (gatewaySelection.get(key)!==selection) return undefined
    return native.postMessage({op:'modelConnectionCatalog',id:selection.connectionId,pricingOnly:true,epoch:selection.epoch})
  }).then(reply=>{
    if (gatewaySelection.get(key)!==selection) return undefined
    const rows=parseMagpieRates((reply as {models?:unknown}|null)?.models)
    const snapshot:Store={fetched:Date.now(),rows}
    gatewayPrices.set(key,snapshot)
    return snapshot
  }).catch(()=>{
    if (gatewaySelection.get(key)===selection) gatewayPrices.delete(key)
    return undefined
  }).finally(()=>{
    if (gatewaySelection.get(key)===selection) gatewayFlights.delete(key)
  })
  gatewayFlights.set(key,flight)
}
const walletKey=(opts?:PricingOptions) => opts?.connectionId==='deepseek' && opts.epoch!==undefined ? String(opts.epoch) : undefined
let lastWallet:{key:string;at:number;currency?:BillingCurrency}|undefined
let activeWallet:PricingOptions|undefined
let readingWallet:string|undefined
function walletCurrency(key:string):BillingCurrency|undefined {
  return lastWallet?.key===key && Date.now()-lastWallet.at<2*fiveMinutes ? lastWallet.currency:undefined
}
export const readBillingCurrency=(payload:unknown):BillingCurrency|undefined=>{
  if (!payload || typeof payload!=='object') return
  const value=payload as {kind?:string;status?:string;scope?:string;stale?:boolean;balances?:{currency?:unknown}[]}
  if (value.kind!=='deepseek'||value.status!=='available'||value.scope!=='provider'||value.stale||!Array.isArray(value.balances)) return
  const currencies=new Set(value.balances.map(x=>typeof x?.currency==='string'?x.currency.toUpperCase():undefined))
  if (currencies.size!==1) return
  const currency=currencies.values().next().value
  return currency==='CNY'||currency==='USD'?currency:undefined
}
const warmWallet=(opts?:PricingOptions):void=>{
  const key=walletKey(opts)
  if (!opts || key===undefined || typeof window==='undefined' || document.visibilityState==='hidden') return
  activeWallet=opts
  if (readingWallet===key || lastWallet?.key===key && Date.now()-lastWallet.at<fiveMinutes) return
  const native=bridge()
  if (!native) return
  readingWallet=key
  void Promise.resolve().then(()=>native.postMessage({op:'providerBudget',connectionId:'deepseek'}))
    .catch(()=>undefined).then(value=>{
      if (walletKey(activeWallet)===key) lastWallet={key,at:Date.now(),currency:readBillingCurrency(value)}
    }).finally(()=>{if (readingWallet===key) readingWallet=undefined})
}
export const prepareBillingPricing = (mode:'official'|'custom'|'unknown',model:string,opts?:PricingOptions) => {
  if (opts?.kind==='magpie') {refreshGateway(opts); return}
  if (mode==='official') warmWallet(opts)
  const intent=pricingIntent(mode,model,opts)
  if (!intent) { if (mode==='custom') void refresh('openrouter'); return }
  active.add(intent.source)
  void refresh(intent.source).then(()=>{
    if (mode==='custom' && intent.source!=='openrouter' && (failure.has(intent.source) || !cache(intent.source)?.rows[intent.model])) void refresh('openrouter')
  })
}
export const startPricingRefresh = () => {
  if (started || typeof window==='undefined') return
  started=true
  const run=()=>{
    if (document.visibilityState==='hidden') return
    for (const source of active) void refresh(source)
    for (const options of gatewaySelection.values()) refreshGateway(options)
    warmWallet(activeWallet)
  }
  run()
  document.addEventListener('visibilitychange',run)
  window.addEventListener('pageshow',run)
  window.addEventListener('focus',run)
  window.setInterval(run,fiveMinutes)
}
// State Council 2026 and 2027 published holiday periods. Weekend
// make-up workdays remain off-peak under DeepSeek's Monday–Friday rule.
const publicHolidays:Readonly<[number,number][]>=[
  [20260101,20260103],[20260215,20260223],[20260404,20260406],[20260501,20260505],
  [20260619,20260621],[20260925,20260927],[20261001,20261007],
  [20270101,20270103],[20270205,20270213],[20270403,20270405],[20270501,20270505],
  [20270609,20270609],[20270915,20270915],[20271001,20271007],
]
const deepSeekWindow=(start:number,finish:number):'Off-peak'|'Peak'|'Off-peak to peak'=>{
  const hour=3600_000, day=24*hour, beijingStart=start+8*hour, beijingFinish=Math.max(start,finish)+8*hour
  if (!(Number.isFinite(start)&&Number.isFinite(finish)) || beijingFinish-beijingStart>7*day) return 'Off-peak to peak'
  let mightPeak=false
  for (let d=Math.floor(beijingStart/day)*day;d<=beijingFinish;d+=day) {
    const time=new Date(d), year=time.getUTCFullYear(), weekday=time.getUTCDay()
    if (weekday===0||weekday===6) continue
    const date=year*10000+(time.getUTCMonth()+1)*100+time.getUTCDate()
    if (publicHolidays.some(([first,last])=>date>=first&&date<=last)) continue
    for (const [a,b] of [[9,12],[14,18]] as const) {
      const from=d+a*hour,to=d+b*hour
      if (beijingStart>=to || beijingFinish<from) continue
      if ((year===2026 || year===2027) && beijingStart>=from && beijingFinish<to) return 'Peak'
      mightPeak=true
    }
  }
  return mightPeak?'Off-peak to peak':'Off-peak'
}
const double=(r:UnitRates):UnitRates => ({
  cacheMiss:r.cacheMiss*2, output:r.output*2, cacheHit:r.cacheHit===undefined?undefined:r.cacheHit*2,
  cacheWrite:r.cacheWrite===undefined?undefined:r.cacheWrite*2,
  cacheWriteLong:r.cacheWriteLong===undefined?undefined:r.cacheWriteLong*2,
})
// Explicit API ID ↔ OpenRouter slug correspondences, checked against their
// public catalog. Similar names are otherwise left unmatched.
const verifiedRouterIDs:Readonly<Record<string,string>>={
  'deepseek-flash':'deepseek/deepseek-v4.1-flash-1017',
  'deepseek-v4-pro':'deepseek/deepseek-v4-pro-0813',
  'claude-opus-5-5':'anthropic/claude-opus-5.5',
  'claude-sonnet-5-5':'anthropic/claude-sonnet-5.5',
  'claude-sonnet-4-6':'anthropic/claude-sonnet-4.6',
  'claude-opus-4-6':'anthropic/claude-opus-4.6',
}
const providerSlug:Partial<Record<PricingSource,string>>={
  deepseek:'deepseek',openai:'openai',anthropic:'anthropic',gemini:'google',minimax:'minimax',glm:'z-ai',qwen:'qwen',
}
const equalRates=(a:UnitRates,b:UnitRates) =>
  a.cacheMiss===b.cacheMiss && a.cacheHit===b.cacheHit && a.cacheWrite===b.cacheWrite &&
  a.cacheWriteLong===b.cacheWriteLong && a.output===b.output
const routerMatch=(rows:Store['rows'],original:string,intent?:Intent):[string,UnitRates]|undefined=>{
  const id=pricingID(original)
  if (!id) return
  const exact=(slug:string):[string,UnitRates]|undefined=>Object.hasOwn(rows,slug)?[slug,rows[slug]!]:undefined
  const qualified=exact(id)
  if (qualified) return qualified
  const leaf=lastModelID(id)
  const official=intent && intent.source!=='openrouter' ? intent.model : officialModelID(leaf)
  const verified=Object.hasOwn(verifiedRouterIDs,official) ? exact(verifiedRouterIDs[official]!) : undefined
  if (verified) return verified
  const vendor=intent && providerSlug[intent.source]
  // Keep the authoritative provider mapping for existing provider-bound
  // queries and bare API IDs. An arbitrary proxy prefix is not a vendor hint.
  const mapped=vendor && (intent.direct || id===leaf) ? exact(vendor+'/'+official) : undefined
  if (mapped) return mapped
  let accepted:[string,UnitRates]|undefined
  for (const [slug,rates] of Object.entries(rows)) {
    if (!/^[a-z0-9._-]+\/[a-z0-9._:-]+$/.test(slug) || lastModelID(slug)!==leaf) continue
    if (accepted && !equalRates(accepted[1],rates)) return undefined
    if (!accepted || slug<accepted[0]) accepted=[slug,rates]
  }
  return accepted
}
export const getPriceSnapshots = (mode:'official'|'custom'|'unknown',model:string,start:number,finish:number,usage?:BillingUsage,opts?:PricingOptions,state:PricingState=nowPricing,requestedModel=model) => {
  if (opts?.kind==='magpie') {
    const key=gatewayKey(opts)
    const snapshot=key ? freshGateway(state.gateway?.(key),start) ?? state.turnGateway?.(key,start,finish) : undefined
    const route=snapshot ? gatewayRoute(snapshot.rows,model,requestedModel) : undefined
    const rates=snapshot && route ? snapshot.rows[route] : undefined
    const tier=opts.tier??usage?.billing_service_tier
    const officialPrice:PriceSnapshot|undefined=rates&&snapshot&&route&&(!tier||['standard','default','auto'].includes(tier.toLowerCase()))&&
      usage?.billing_standard_text!==false ? {
        source:'magpie',url:magpiePricingSource,model:route,currency:'USD',rates:{...rates},region:'Magpie',tier:'Gateway catalog',
        checked:new Date(snapshot.fetched).toISOString().slice(0,10),retrieved:snapshot.fetched,origin:'live',
      } : undefined
    return {officialPrice,channelQuote:undefined,alternatePrice:undefined}
  }
  const intent=pricingIntent(mode,model,opts)
  const source=intent?.source
  const supportedTier=opts?.tier ?? (usage && usage.billing_service_tier)
  // These rate cards cover standard text only. Never apply them to another
  // region, accelerated tier, subscription, audio, or free quota.
  const permittedTier=!supportedTier || ['standard','default','auto'].includes(supportedTier.toLowerCase())
  let officialPrice:PriceSnapshot|undefined
  let alternatePrice:PriceSnapshot|undefined
  if (source && source!=='openrouter' && intent && permittedTier && usage?.billing_standard_text!==false &&
      intent.region!=='Unverified region' && (!opts?.region || opts.region.toLowerCase()===intent.region.toLowerCase())) {
    const built=bundled[source].find(row=>row.model===intent.model)
    const key=walletKey(opts)
    const knownCurrency=opts?.currency??(mode==='official'&&key!==undefined?state.wallet?.(key):undefined)
    const currency=source==='deepseek'?(knownCurrency??'CNY'):source==='qwen'?'CNY':'USD'
    const selected=source==='deepseek'&&currency==='USD'?'deepseek-usd':source
    const fresh=state.cache(selected)
    let remote=fresh?.rows[intent.model]
    let rates=remote ?? (selected==='deepseek-usd'?deepSeekDollarRates[intent.model]:built?.rates)
    let tier='Standard'
    if (source==='gemini') tier='Standard paid text'
    if (source==='qwen') {
      if (!intent.direct || !usage) rates=undefined
      else {
        const input=usage.input_tokens+usage.cache_read_input_tokens+usage.cache_creation_input_tokens
        if (input>1_000_000) rates=undefined
        else if (input>256_000) {
          remote=fresh?.rows[intent.model+'|long']
          rates=remote??rate(4.8,.48,28.8,6)
          tier='Standard · 256K–1M input'
        } else tier='Standard · ≤256K input'
      }
    }
    const window=source==='deepseek'?deepSeekWindow(start,finish):undefined
    if (window) tier=window
    if (rates) officialPrice={source,model:intent.model,url:pricingLinks[source],
      currency,
      region:intent.region,tier,rates:window==='Peak'?double(rates):rates,context:built?.context,
      checked:remote&&fresh?new Date(fresh.fetched).toISOString().slice(0,10):checked,
      retrieved:remote&&fresh?fresh.fetched:undefined,origin:remote?'live':'builtin',
      ...(window==='Off-peak to peak' && {upperRates:double(rates)}),referenceOnly:!intent.direct || source==='deepseek'&&!knownCurrency,
      ...(source==='deepseek'&&intent.direct&&!knownCurrency&&{currencyUnverified:true})}
    if (officialPrice && source==='deepseek' && intent.direct) {
      if (currency==='USD') officialPrice.url=deepSeekUSD
      const otherCurrency=currency==='USD'?'CNY':'USD'
      const other=state.cache(otherCurrency==='USD'?'deepseek-usd':'deepseek')
      const otherLive=other?.rows[intent.model]
      const otherRates=otherLive??(otherCurrency==='USD'?deepSeekDollarRates[intent.model]:built?.rates)
      if (otherRates) alternatePrice={...officialPrice,currency:otherCurrency,rates:window==='Peak'?double(otherRates):otherRates,
        url:otherCurrency==='USD'?deepSeekUSD:pricingLinks.deepseek,
        upperRates:window==='Off-peak to peak'?double(otherRates):undefined,origin:otherLive?'live':'builtin',referenceOnly:true,
        retrieved:otherLive?other?.fetched:undefined,checked:otherLive&&other?new Date(other.fetched).toISOString().slice(0,10):checked}
    }
  }
  const needQuote=!officialPrice || officialPrice.referenceOnly || (source!==undefined && state.hasFailure(source)) ||
    (source!==undefined && source!=='openrouter' && !state.cache(source)?.rows[intent!.model])
  const router=mode==='custom'&&!(intent?.source==='deepseek'&&intent.direct)&&needQuote?state.cache('openrouter'):undefined
  const match=router && routerMatch(router.rows,model,intent)
  const channelQuote:PriceSnapshot|undefined=match&&router?{
    source:'openrouter',model:match[0],url:pricingLinks.openrouter,currency:'USD',region:'OpenRouter',tier:'Public channel quote',
    rates:match[1],checked:new Date(router.fetched).toISOString().slice(0,10),retrieved:router.fetched,
    origin:'live',referenceOnly:true,
  }:undefined
  const substitute=channelQuote && source && ['openai','anthropic','gemini'].includes(source) && state.hasFailure(source)
  return { officialPrice:substitute?undefined:officialPrice, channelQuote,alternatePrice }
}
