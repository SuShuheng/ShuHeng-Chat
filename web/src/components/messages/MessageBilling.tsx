import { useState } from 'react'
import { createBillingFormat } from '../../utils/billingFormat.js'
import { useSettings } from '../../services/settings.js'
import { billingTotal, costBreakdown, messagePrice, tokensForBilling, type PriceSnapshot } from '../../services/chat/billing.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import styles from './MessageBilling.module.css'

const strings = {
  'zh-CN': {
    title: '本轮 API 用量与费用', estimate: '模型费用估算',
    official: 'DeepSeek 官方 API · 按量计费', custom: '第三方服务商 · 请以其账单为准',
    unavailable: '暂无可确认的用量或费用', missingUsage: '服务端未返回最终 Token 用量，未知不代表免费。',
    history: '这条历史回复没有可核实的计费记录，无法还原费用。',
    partial: '仅合计可估算的请求；其余请求或更早的续写费用未知。',
    ref: 'DeepSeek 官方计价', scope: '以开放平台账单为准；不含文件解析、语音等单独计费项目。',
    peak: '高峰窗口内按闲时至峰时给出区间，法定节假日为空闲时段。',
    offPeak: '按北京时间空闲时段费率估算。',
    tokens: '模型 Token 总消耗', cacheHit: '输入 · 缓存命中', cacheMiss: '输入 · 缓存未命中',
    output: '输出（含思考）', rate: '元 / 百万 tokens', request: '请求',
    unknownPrice: '没有可验证的适用单价，无法估算金额。', date: '费率核对',
    context: '最近一次请求占 100 万 Token 上下文的约',
  },
  'zh-TW': {
    title: '本輪 API 用量與費用', estimate: '模型費用估算',
    official: 'DeepSeek 官方 API · 按量計費', custom: '第三方服務商 · 請以其帳單為準',
    unavailable: '暫無可確認的用量或費用', missingUsage: '服務端未返回最終 Token 用量，未知不代表免費。',
    history: '這條歷史回復沒有可核實的計費記錄，無法還原費用。',
    partial: '僅合計可估算的請求；其餘請求或更早的續寫費用未知。',
    ref: 'DeepSeek 官方計價', scope: '以開放平台帳單為準；不含檔案解析、語音等單獨計費項目。',
    peak: '高峰窗口內按閒時至峰時給出區間，法定節假日為空閒時段。',
    offPeak: '按北京時間空閒時段費率估算。',
    tokens: '模型 Token 總消耗', cacheHit: '輸入 · 快取命中', cacheMiss: '輸入 · 快取未命中',
    output: '輸出（含思考）', rate: '元 / 百萬 tokens', request: '請求',
    unknownPrice: '沒有可驗證的適用單價，無法估算金額。', date: '費率核對',
    context: '最近一次請求佔 100 萬 Token 上下文的約',
  },
  'en-US': {
    title: 'API usage and cost', estimate: 'Estimated model cost',
    official: 'Official DeepSeek API · pay per use', custom: 'Third-party provider · check its bill',
    unavailable: 'No confirmed usage or cost', missingUsage: 'No final token usage returned. Unknown does not mean free.',
    history: 'This older reply has no verifiable billing record.',
    partial: 'Total covers estimable requests only; other requests or older continuations are excluded.',
    ref: 'Official DeepSeek pricing', scope: 'Check the platform bill for actual charges. Separately billed services such as file parsing and audio are excluded.',
    peak: 'Peak-window amounts are shown as an off-peak-to-peak range; Chinese public holidays are off-peak.',
    offPeak: 'Estimated using the Beijing-time off-peak rate.',
    tokens: 'Total model tokens', cacheHit: 'Input · cache hit', cacheMiss: 'Input · cache miss',
    output: 'Output (includes reasoning)', rate: 'CNY / million tokens', request: 'Request',
    unknownPrice: 'No verified rate applies; cost cannot be estimated.', date: 'Rates checked',
    context: 'Estimated share used by latest request of the 1M-token context window:',
  },
}
const icon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <ellipse cx="12" cy="6" rx="8" ry="3.5" />
    <path d="M4 6v12c0 2 3.6 3.5 8 3.5s8-1.5 8-3.5V6M4 12c0 2 3.6 3.5 8 3.5s8-1.5 8-3.5" />
  </svg>
)

const detail = {
  'zh-CN': {
    usageTotal:'已记录的模型 Token', estimate:'模型费用小计（估算）', official:'官方公开计价',
    live:'已联网核对', builtin:'内置已核对价格', quote:'OpenRouter 渠道报价（美元，不计入小计）',
    reference:'按模型官方价参考估算；实际服务商账单可能不同。',
    write:'输入 · 缓存写入', write5m:'输入 · 缓存写入（5 分钟）', write1h:'输入 · 缓存写入（1 小时）',
    reasoning:'思考 Token（已计入输出）', known:'按可核实的 Token 分项估算',
    splitMissing:'缺少可信的缓存明细或适用单价，不能估算整笔费用。',
    perMillion:'每百万 tokens', source:'价格来源', point:'查看时的渠道报价，不是历史实际扣款',
    currencyUSD:'美元', currencyCNY:'人民币', magpie:'Magpie 网关模型目录价格', otherCurrency:'另一币种的官方价格（不计入小计）', walletUnknown:'无法确认账户扣款币种，两种价格均仅供参考，不计入小计。', promptAssistance:'账单分析', titleCall:'提示词辅助 · 标题生成',
  },
  'zh-TW': {
    usageTotal:'已記錄的模型 Token', estimate:'模型費用小計（估算）', official:'官方公開計價',
    live:'已連網核對', builtin:'內建已核對價格', quote:'OpenRouter 渠道報價（美元，不計入小計）',
    reference:'依模型官方價格估算；實際服務商帳單可能不同。',
    write:'輸入 · 快取寫入', write5m:'輸入 · 快取寫入（5 分鐘）', write1h:'輸入 · 快取寫入（1 小時）',
    reasoning:'推理 Token（已計入輸出）', known:'依可核實的 Token 分項估算',
    splitMissing:'缺少可信的快取明細或適用單價，無法估算整筆費用。',
    perMillion:'每百萬 tokens', source:'價格來源', point:'查看時的渠道報價，不是歷史實際扣款',
    currencyUSD:'美元', currencyCNY:'人民幣', magpie:'Magpie 閘道模型目錄價格', otherCurrency:'另一幣別的官方價格（不計入小計）', walletUnknown:'無法確認帳戶扣款幣別，兩種價格均僅供參考，不計入小計。', promptAssistance:'帳單分析', titleCall:'提示詞輔助 · 標題產生',
  },
  'en-US': {
    usageTotal:'Recorded model tokens', estimate:'Estimated model subtotals', official:'Official public pricing',
    live:'Checked online', builtin:'Bundled verified rates', quote:'OpenRouter channel quote (USD; excluded from subtotals)',
    reference:'Estimated using the published model rate; your provider may charge differently.',
    write:'Input · cache writes', write5m:'Input · cache writes (5 min)', write1h:'Input · cache writes (1 hour)',
    reasoning:'Reasoning tokens (included in output)', known:'Estimated from verifiable token categories',
    splitMissing:'A verified cache split or applicable rate is missing, so the total cannot be estimated.',
    perMillion:'per million tokens', source:'Pricing source', point:'Channel quote at viewing time, not historical charges',
    currencyUSD:'USD', currencyCNY:'CNY', magpie:'Magpie gateway catalog rates', otherCurrency:'Official rate in another currency (excluded from subtotal)', walletUnknown:'The account billing currency could not be verified. Both rates are references and are excluded from the subtotal.', promptAssistance:'Billing analysis', titleCall:'Prompt assistance · Title generation',
  },
}

export const MessageBilling = ({ message }: { message: AssistantMessage }) => {
  const [open,setOpen]=useState(false)
  const locale=useSettings(state=>state.locale)
  const t=strings[locale], d=detail[locale]
  const calls=message.billing, total=billingTotal(calls,message.billingEarlierUnknown)
  const { range, percent }=createBillingFormat(locale)
  const countFormat=new Intl.NumberFormat(locale)
  const searchLabel=locale==='en-US'?'Web search':locale==='zh-TW'?'智慧搜尋':'智能搜索'
  const magpieUsageMissing=locale==='en-US'?'Magpie search did not supply usage or charges. Check the gateway or its search provider.':locale==='zh-TW'
    ?'Magpie 搜尋未提供用量或費用，請以閘道或搜尋服務商紀錄為準。'
    :'Magpie 搜索未提供用量或费用，请以网关或搜索服务商记录为准。'
  const label=(name:'cacheHit'|'cacheMiss'|'cacheWrite'|'write5m'|'write1h'|'output') =>
    name==='cacheWrite'?d.write:name==='write5m'?d.write5m:name==='write1h'?d.write1h:t[name]
  const priceLines=(price:PriceSnapshot, usage:ReturnType<typeof tokensForBilling>, alternate=false)=>{
    const quoted=price.source==='openrouter'
    const details=usage?costBreakdown(usage,price):undefined
    return <>
      <p className={styles.caption}>
        <a href={price.url} rel="noreferrer">{quoted?d.quote:alternate?d.otherCurrency:price.source==='magpie'?d.magpie:d.official}</a>
        {' · '}{price.region}{' · '}{price.tier}{' · '}{price.origin==='live'?d.live:d.builtin}{' · '}{price.checked}
      </p>
      {price.currencyUnverified&&!alternate&&<p className={styles.caption}>{d.walletUnknown}</p>}
      {price.referenceOnly&&!quoted&&!alternate&&!price.currencyUnverified&&<p className={styles.caption}>{d.reference}</p>}
      {!quoted&&usage&&!details?.cost&&<p className={styles.caption}>{d.splitMissing}</p>}
      {!quoted&&details?.cost&&<p className={styles.caption}>{d.known}: <b>{range(details.cost.min,details.cost.max,price.currency)}</b></p>}
      <dl className={styles.lines}>
        {(details?.lines ?? (['cacheHit','cacheMiss','cacheWrite','output'] as const).map(name=>({
          name, count:undefined, minRate:price.rates[name], maxRate:price.upperRates?.[name]??price.rates[name], amount:undefined,
        }))).map(line=> <div className={styles.line} key={line.name}>
          <dt>{label(line.name)}</dt>
          <dd>
            {usage&&<span>{line.count===undefined?'—':countFormat.format(line.count)+' tokens'}</span>}
            {line.minRate!==undefined&&line.maxRate!==undefined&&
              <span className={styles.caption}>{range(line.minRate,line.maxRate,price.currency)} {d.perMillion}</span>}
            {line.amount&&<b>{range(line.amount.min,line.amount.max,price.currency)}</b>}
          </dd>
        </div>)}
      </dl>
    </>
  }
  return <>
    <IconButton icon={icon} size="xs" tooltip={t.title} tooltipPlacement="bottom" aria-haspopup="dialog" onClick={()=>setOpen(true)} />
    {open&&<Modal title={t.title} className={styles.panel} mainClassName={styles.body} closable onClose={()=>setOpen(false)}>
      <div className={styles.total}>
        <span>{d.estimate}</span>
        <strong>{total.known?(['CNY','USD'] as const).flatMap(currency=>{
          const subtotal=total.byCurrency[currency]
          return subtotal?[range(subtotal.min,subtotal.max,currency)]:[]
        }).join(' · '):'—'}</strong>
      </div>
      <p className={styles.caption}>{total.tokens!==undefined?d.usageTotal+': '+countFormat.format(total.tokens):t.unavailable}</p>
      {!calls?.length&&<p>{t.history}</p>}
      {total.partial&&total.known>0&&<p className={styles.caption}>{t.partial}</p>}
      {calls?.map((call,index)=>{
        const tokens=tokensForBilling(call.usage)
        const official=messagePrice(call)
        const quote=call.channelQuote
        const context=official?.context&&tokens?tokens.total/official.context:null
        return <section className={styles.breakdown} key={index}>
          <h3>{call.purpose==='title'?d.titleCall+' · '+call.model:call.purpose==='prompt-assistance'?d.promptAssistance+' · '+call.model:call.purpose==='image-generation' || call.purpose==='image-edit' ? ((locale==='en-US' ? call.purpose==='image-edit'?'Image edit':'Image generation' : locale==='zh-TW' ? call.purpose==='image-edit'?'圖片編輯':'圖片生成' : call.purpose==='image-edit'?'图片编辑':'图片生成')+' · '+call.model) : call.purpose==='search' ? searchLabel+' · '+(call.searchProvider==='deepseek'?'DeepSeek Flash':'Magpie') : (calls.length>1?t.request+' '+(index+1)+' · ':'')+call.model}</h3>
          {call.mode!=='unknown'&&<p className={styles.caption}>{t[call.mode]}</p>}
          {!tokens&&<p className={styles.caption}>{call.searchProvider==='magpie'?magpieUsageMissing:t.missingUsage}</p>}
          {!official&&tokens&&<p className={styles.caption}>{t.unknownPrice}</p>}
          {official&&priceLines(official,tokens)}
          {!official&&tokens&&<p className={styles.caption}>{d.usageTotal}: {countFormat.format(tokens.total)}</p>}
          {!official&&!quote&&tokens&&
            <dl className={styles.lines}>
              {(['cacheHit','cacheMiss','cacheWrite','output'] as const).map(name =>
                (name !== 'cacheWrite' || tokens.cacheWrite > 0) && <div className={styles.line} key={name}>
                  <dt>{label(name)}</dt>
                  <dd>{name !== 'output' && !tokens.cacheKnown ? '—' : countFormat.format(tokens[name]) + ' tokens'}</dd>
                </div>)}
            </dl>}
          {tokens?.reasoning!==undefined&&<p className={styles.caption}>{d.reasoning}: {countFormat.format(tokens.reasoning)}</p>}
          {context!==null&&context!==undefined&&official?.context===1_000_000&&
            <p className={styles.caption}>{t.context} {percent(context)}</p>}
          {call.alternatePrice&&priceLines(call.alternatePrice,tokens,true)}
          {quote&&priceLines(quote,official?undefined:tokens)}
        </section>
      })}
      {calls?.some(call=>messagePrice(call))&&<p className={styles.caption}>{t.scope}</p>}
    </Modal>}
  </>
}
