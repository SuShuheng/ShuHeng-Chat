export const telemetryText = {
  'zh-CN': {
    bar: '对话状态', reply: '回复性能', first: '首字时延', speed: '解码速度', average: '平均解码速度',
    context: '上下文占用', budget: '服务商额度', balance: '余额', quota: '套餐额度', remaining: '剩余',
    noData: '暂无可确认的数据。', noFirst: '旧回复或未收到内容词元，无法还原首字时延。',
    noSpeed: '缺少最终用量或有效的流式样本，无法计算解码速度。',
    timing: '首字时延从发出模型请求到收到首个内容词元（思考、正文或工具参数），不含发送前的准备时间。解码速度按可测的正文流和服务商返回的词元数估算。',
    contextHelp: '按当前分支最近一次有最终用量的模型请求估算（输入＋输出）；不含草稿，也不累加历史用量。',
    cacheDetail: '最近一次主模型请求的输入缓存',
    cacheHit: '缓存命中词元', cacheMiss: '缓存未命中词元', cacheRate: '缓存命中率',
    cacheHelp: '仅统计当前分支最近一次主模型请求的输入。命中率＝命中词元 ÷ 输入词元，缓存写入计入未命中。',
    cacheUnavailable: '当前分支最近一次主模型请求暂无可确认的缓存数据。',
    averageHelp: '只统计当前分支已测得的回复，不含其他分支或缺少数据的回复。',
    loading: '正在查询…', unsupported: '此服务商尚不支持额度查询。', unavailable: '未返回可用额度，请以服务商后台为准。',
    noKey: '配置该服务商的 API Key 后可查询额度。', refresh: '刷新额度', checked: '查询时间',
    ms: '毫秒', sec: '秒', rate: '词元/秒', tokens: '词元', reset: '重置', granted: '赠送余额', toppedUp: '充值余额',
  },
  'zh-TW': {
    bar: '對話狀態', reply: '回覆效能', first: '首字延遲', speed: '解碼速度', average: '平均解碼速度',
    context: '上下文用量', budget: '服務商額度', balance: '餘額', quota: '方案額度', remaining: '剩餘',
    noData: '暫無可確認的資料。', noFirst: '舊回覆或未收到內容詞元，無法還原首字延遲。',
    noSpeed: '缺少最終用量或有效的串流樣本，無法計算解碼速度。',
    timing: '首字延遲從發出模型請求到收到首個內容詞元（思考、正文或工具參數），不含傳送前的準備時間。解碼速度依可量測的正文串流和服務商回傳的詞元數估算。',
    contextHelp: '依目前分支最近一次有最終用量的模型請求估算（輸入＋輸出）；不含草稿，也不累加歷史用量。',
    cacheDetail: '最近一次主模型請求的輸入快取',
    cacheHit: '快取命中詞元', cacheMiss: '快取未命中詞元', cacheRate: '快取命中率',
    cacheHelp: '僅統計目前分支最近一次主模型請求的輸入。命中率＝命中詞元 ÷ 輸入詞元，快取寫入計入未命中。',
    cacheUnavailable: '目前分支最近一次主模型請求暫無可確認的快取資料。',
    averageHelp: '只統計目前分支已量測的回覆，不含其他分支或缺少資料的回覆。',
    loading: '正在查詢…', unsupported: '此服務商尚不支援額度查詢。', unavailable: '未回傳可用額度，請以服務商後台為準。',
    noKey: '設定服務商的 API Key 後可查詢額度。', refresh: '重新整理額度', checked: '查詢時間',
    ms: '毫秒', sec: '秒', rate: '詞元/秒', tokens: '詞元', reset: '重設', granted: '贈送餘額', toppedUp: '儲值餘額',
  },
  'en-US': {
    bar: 'Chat status', reply: 'Reply performance', first: 'Time to first token', speed: 'Decode speed', average: 'Average decode speed',
    context: 'Context usage', budget: 'Provider budget', balance: 'Balance', quota: 'Plan quota', remaining: 'remaining',
    noData: 'No confirmed data yet.', noFirst: 'No first-token timing was recorded for this reply.',
    noSpeed: 'No final usage or usable streaming sample was recorded.',
    timing: 'First-token time runs from sending the model request to receiving its first reasoning, answer, or tool-argument token. Preparation before dispatch is excluded. Decode speed is estimated from the observable answer stream and provider-reported tokens.',
    contextHelp: 'Latest model request on this branch with final usage (input + output). Draft text and cumulative historical usage are excluded.',
    cacheDetail: 'Input cache for the latest main model request',
    cacheHit: 'Cache-hit tokens', cacheMiss: 'Cache-miss tokens', cacheRate: 'Cache hit rate',
    cacheHelp: 'Input only, from the latest main model request on this branch. Hit rate = hits ÷ total input. Cache writes count as misses.',
    cacheUnavailable: 'No confirmed cache data for the latest main model request on this branch.',
    averageHelp: 'Includes measured replies on this branch only, excluding replies without data.',
    loading: 'Checking…', unsupported: 'This provider does not support budget lookup here.', unavailable: 'No budget data returned. Check the provider dashboard.',
    noKey: 'Set this provider’s API key to check its budget.', refresh: 'Refresh budget', checked: 'Checked',
    ms: 'ms', sec: 's', rate: 'Tokens/s', tokens: 'tokens', reset: 'Resets', granted: 'Granted balance', toppedUp: 'Topped-up balance',
  },
} as const
export type Locale = keyof typeof telemetryText
const decimals = (locale: Locale, value: number, maximumFractionDigits: number) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits }).format(value)
const positive = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
export const latencyLabel = (locale: Locale, v?: number) => !positive(v) ? '—' :
  v < 1000 ? `${decimals(locale, v, 0)} ${telemetryText[locale].ms}` :
    `${decimals(locale, v / 1000, 2)} ${telemetryText[locale].sec}`
export const speedLabel = (locale: Locale, v?: number) => !positive(v) ? '—' :
  `${v > 0 && v < 0.1 ? '<0.1' : decimals(locale, v, 1)} ${telemetryText[locale].rate}`
export const contextLabel = (locale: Locale, ratio?: number) => !positive(ratio) ? '—' :
  ratio > 0 && ratio < 0.001 ? '<0.1%' : `${decimals(locale, ratio * 100, 1)}%`
export const currencyLabel = (locale: Locale, currency: string, value?: number) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (Math.abs(value) > 0 && Math.abs(value) < 0.0001) return value > 0 ? `<0.0001 ${currency}` : `>−0.0001 ${currency}`
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 4 }).format(value)
  } catch { return `${decimals(locale, value, 4)} ${currency}` }
}

