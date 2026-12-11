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
const endpoints = { ...pricingLinks, openai: pricingLinks.openai + '.md',
  gemini: pricingLinks.gemini + '.md', openrouter: 'https://openrouter.ai/api/v1/models' }
export type PricingSource = keyof typeof pricingLinks
export type OfficialPricingSource = Exclude<PricingSource, 'openrouter'>
export type BillingCurrency = 'CNY' | 'USD'
export type PricingOptions = { base?: string; provider?: string; region?: string; tier?: string }
export type UnitRates = { cacheMiss: number; cacheHit?: number; cacheWrite?: number; cacheWriteLong?: number; output: number }
export type PriceSnapshot = {
  source: PricingSource; url: string; checked: string; retrieved?: number
  currency: BillingCurrency; model: string; region: string; tier: string
  rates: UnitRates; upperRates?: UnitRates; context?: number
  referenceOnly?: boolean; origin: 'builtin' | 'live'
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
export const parseOfficialRates = (source: OfficialPricingSource, raw: string, model: string, parsedTables?: string[][][]): UnitRates | undefined => {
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
    const rows = pages.flat().map(r=>r.map(t=>t.replace(/\s/g,'')))
    const header = rows.find(r=>r[0]==='模型' && r.some(v=>v.startsWith('deepseek-flash')))
    const col = header?.findIndex(v=>v.startsWith(model)) ?? -1
    const values = rows.filter(r=>r.includes('空闲时段')||r.includes('高峰时段'))
      .map(r=>r.slice(-2).map(v=>parsePrice(v,false)))
    if (col<1 || values.length!==6 || values.some(r=>r.length!==2 || r.some(x=>x===undefined))) return
    const a=values.map(r=>r[col-1]!)
    if (a[1]!==a[0]!*2 || a[3]!==a[2]!*2 || a[5]!==a[4]!*2) return
    return rate(a[2]!,a[0],a[4]!)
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
const checked='2026-12-08'
const fiveMinutes=300_000
const cacheKey='chat-demo:official-public-price:v1:'
type Store = { fetched: number; rows: Record<string,UnitRates> }
const validRates=(r:UnitRates) => Object.values(r).every(n=>n===undefined || typeof n==='number' && Number.isFinite(n) && n>=0 && n<=100_000)
const loadCache=(src:PricingSource):Store|undefined=>{
  try {
    const raw=typeof localStorage==='undefined' ? null : localStorage.getItem(cacheKey+src)
    const value=raw ? JSON.parse(raw) as Store : undefined
    if (value && Number.isFinite(value.fetched) && value.fetched>0 && value.fetched<=Date.now()+fiveMinutes &&
        value.rows && typeof value.rows==='object' && Object.values(value.rows).every(r=>r && validRates(r) && typeof r.cacheMiss==='number' && typeof r.output==='number' )) return value
  } catch {}
  return undefined
}
const memory = new Map<PricingSource,Store>()
const failure = new Map<PricingSource,{ count:number; retryAt:number }>()
const flights = new Map<PricingSource,Promise<void>>()
const active = new Set<PricingSource>(['deepseek'])
const cache=(source:PricingSource) => memory.get(source) ?? loadCache(source)
type PricingState = { cache: (source:PricingSource)=>Store|undefined; hasFailure: (source:PricingSource)=>boolean }
const nowPricing:PricingState={cache,hasFailure:source=>failure.has(source)}
export const freezePricing = ():PricingState => {
  const sources=Object.keys(pricingLinks) as PricingSource[]
  const records=new Map(sources.map(source=>[source,cache(source)]))
  const failed=new Set(failure.keys())
  return {cache:source=>records.get(source),hasFailure:source=>failed.has(source)}
}
let started=false
const bridge = () => (window as unknown as {webkit?: { messageHandlers?: {seekDeck?: {postMessage: (value:object)=>Promise<unknown>}}}}).webkit?.messageHandlers?.seekDeck
const getDocument=async(source:PricingSource) => {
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
const refresh=(source:PricingSource):Promise<void> => {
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
        for (const row of bundled[source]) {
          const rates=parseOfficialRates(source,raw,row.model,parsed)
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
      if (source!=='openrouter') void refresh('openrouter')
    }
  })().finally(()=>{flights.delete(source)})
  flights.set(source,done)
  return done
}
export const prepareBillingPricing = (mode:'official'|'custom'|'unknown',model:string,opts?:PricingOptions) => {
  const intent=pricingIntent(mode,model,opts)
  if (!intent) { if (mode==='custom') void refresh('openrouter'); return }
  active.add(intent.source)
  void refresh(intent.source).then(()=>{
    if (intent.source!=='openrouter' && (failure.has(intent.source) || !cache(intent.source)?.rows[intent.model])) void refresh('openrouter')
  })
}
export const startPricingRefresh = () => {
  if (started || typeof window==='undefined') return
  started=true
  const run=()=>{
    if (document.visibilityState==='hidden') return
    for (const source of active) void refresh(source)
  }
  run()
  document.addEventListener('visibilitychange',run)
  window.addEventListener('pageshow',run)
  window.addEventListener('focus',run)
  window.setInterval(run,fiveMinutes)
}
const peakWindow=(ms:number)=>{
  const time=new Date(ms+8*3600_000), hour=time.getUTCHours(), day=time.getUTCDay()
  return day>0&&day<6&&((hour>=9&&hour<12)||(hour>=14&&hour<18))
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
export const getPriceSnapshots = (mode:'official'|'custom'|'unknown',model:string,start:number,finish:number,usage?:BillingUsage,opts?:PricingOptions,state:PricingState=nowPricing) => {
  const intent=pricingIntent(mode,model,opts)
  const source=intent?.source
  const supportedTier=opts?.tier ?? (usage && usage.billing_service_tier)
  // These rate cards cover standard text only. Never apply them to another
  // region, accelerated tier, subscription, audio, or free quota.
  const permittedTier=!supportedTier || ['standard','default','auto'].includes(supportedTier.toLowerCase())
  let officialPrice:PriceSnapshot|undefined
  if (source && source!=='openrouter' && intent && permittedTier && usage?.billing_standard_text!==false &&
      intent.region!=='Unverified region' && (!opts?.region || opts.region.toLowerCase()===intent.region.toLowerCase())) {
    const built=bundled[source].find(row=>row.model===intent.model)
    const fresh=state.cache(source)
    let remote=fresh?.rows[intent.model]
    let rates=remote ?? built?.rates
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
    const isPeak=source==='deepseek' && (peakWindow(start)||peakWindow(finish))
    if (source==='deepseek') tier=isPeak?'Off-peak to peak':'Off-peak'
    if (rates) officialPrice={source,model:intent.model,url:pricingLinks[source],
      currency:source==='deepseek'||source==='qwen'?'CNY':'USD',
      region:intent.region,tier,rates,context:built?.context,
      checked:remote&&fresh?new Date(fresh.fetched).toISOString().slice(0,10):checked,
      retrieved:remote&&fresh?fresh.fetched:undefined,origin:remote?'live':'builtin',
      ...(isPeak && {upperRates:double(rates)}),referenceOnly:!intent.direct}
  }
  const needQuote=!officialPrice || officialPrice.referenceOnly || (source!==undefined && state.hasFailure(source)) ||
    (source!==undefined && source!=='openrouter' && !state.cache(source)?.rows[intent!.model])
  const router=needQuote?state.cache('openrouter'):undefined
  const match=router && routerMatch(router.rows,model,intent)
  const channelQuote:PriceSnapshot|undefined=match&&router?{
    source:'openrouter',model:match[0],url:pricingLinks.openrouter,currency:'USD',region:'OpenRouter',tier:'Public channel quote',
    rates:match[1],checked:new Date(router.fetched).toISOString().slice(0,10),retrieved:router.fetched,
    origin:'live',referenceOnly:true,
  }:undefined
  const substitute=channelQuote && source && ['openai','anthropic','gemini'].includes(source) && state.hasFailure(source)
  return { officialPrice:substitute?undefined:officialPrice, channelQuote }
}
