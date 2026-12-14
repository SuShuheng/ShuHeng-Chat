import { useEffect, useMemo, useCallback, useRef, useState } from 'react'
import type { Session } from '../../services/chat/types.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import { useComposerMetrics } from '../../services/chat/composerMetrics.js'
import { contextUsageForMessages } from '../../services/chat/contextUsage.js'
import { averageReplyPerformance } from '../../services/chat/performance.js'
import { getCatalogModel, useModelCatalog } from '../../services/models/catalog.js'
import { useNativeProvider } from '../../services/api/nativeBridge.js'
import { getProviderBudget, type ProviderBudget, type ProviderQuota } from '../../services/models/providerBudget.js'
import { useSettings } from '../../services/settings.js'
import { Modal } from '../base/Modal.js'
import { Button } from '../base/Button.js'
import { SpeedGlyph, WalletGlyph } from './glyphs.js'
import { contextLabel, currencyLabel, speedLabel, telemetryText, type Locale } from './text.js'
import styles from './Telemetry.module.css'

type Detail = 'context' | 'speed' | 'budget'
const refreshMs = 60_000
const cache = new Map<string, { started: number, response: Promise<ProviderBudget> }>()
const quotaName = {
  'en-US': { '5h': '5h', '7d': '7d', month: 'Monthly', period: 'Period', account: 'Account', lifetime: 'Lifetime', day: 'Daily', week: 'Weekly', days: 'Days', hours: 'Hours' },
  'zh-CN': { '5h': '5 小时', '7d': '7 天', month: '月度', period: '周期', account: '账号', lifetime: '累计', day: '每日', week: '每周', days: '天', hours: '小时' },
  'zh-TW': { '5h': '5 小時', '7d': '7 天', month: '每月', period: '週期', account: '帳號', lifetime: '累計', day: '每日', week: '每週', days: '天', hours: '小時' },
} as const
const shortQuota = (locale: Locale, code: keyof typeof quotaName['en-US']) => code === '5h' || code === '7d' ? code : quotaName[locale][code]
const gatewayLabel = { 'en-US': 'Magpie gateway quota', 'zh-CN': 'Magpie 网关额度', 'zh-TW': 'Magpie 閘道額度' } as const
const periodName = (locale: Locale, row: ProviderQuota) => {
  const n = row.label === 'days' ? row.windowDays : row.label === 'hours' ? row.windowHours : undefined
  if (!n) return shortQuota(locale, row.label)
  if (locale === 'en-US') return 'Every ' + n + (row.label === 'days' ? (n === 1 ? ' day' : ' days') : (n === 1 ? ' hour' : ' hours'))
  return '每 ' + n + ' ' + quotaName[locale][row.label]
}
const ContextRing = ({ ratio }: { ratio?: number }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" aria-hidden="true">
    <circle className={styles.ringTrack} cx="12" cy="12" r="8.2" />
    {ratio !== undefined && ratio > 0 && <circle className={styles.ringFill} cx="12" cy="12" r="8.2"
      pathLength="100" strokeDasharray={`${Math.min(100, ratio * 100)} 100`} transform="rotate(-90 12 12)" strokeLinecap="round" />}
  </svg>
)
const dateLabel = (locale: Locale, n?: number) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 8.64e15
  ? new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(n) : undefined

const useBudget = (connectionId: string | undefined, modelId: string | undefined, identity: string, enabled: boolean) => {
  const [budgetState, setBudgetState] = useState<{ identity: string, data?: ProviderBudget, checking: boolean }>()
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (!enabled || !connectionId) return
    let active = true
    let latest = 0
    const run = (force: boolean) => {
      if (document.visibilityState === 'hidden') return
      const now = Date.now()
      let item = cache.get(identity)
      if (!item || force || now - item.started >= refreshMs) {
        const response = getProviderBudget(connectionId, modelId).catch(() => undefined)
        item = { started: now, response: response.then(value => value ?? { kind: connectionId === 'deepseek' ? 'deepseek' : 'magpie', status: 'unavailable' }) }
        cache.delete(identity)
        cache.set(identity, item)
        if (cache.size > 16) cache.delete(cache.keys().next().value!)
      }
      const sequence = ++latest
      setBudgetState(old => ({ identity, data: old?.identity === identity ? old.data : undefined, checking: true }))
      void item.response.then(data => {
        if (active && sequence === latest) setBudgetState(old => {
          const fallback = old?.identity === identity ? old.data : undefined
          return { identity, checking: false,
            data: data.kind === 'magpie' && data.reason === 'transient' && fallback?.scope === 'gateway-key' && fallback.status === 'available'
              ? { ...fallback, stale: true, reportedAt: fallback.reportedAt ?? fallback.checkedAt } : data }
        })
      })
    }
    run(refresh > 0)
    const tick = window.setInterval(() => run(false), refreshMs)
    const onVisible = () => run(false)
    document.addEventListener('visibilitychange', onVisible)
    return () => { active = false; window.clearInterval(tick); document.removeEventListener('visibilitychange', onVisible) }
  }, [connectionId, modelId, identity, enabled, refresh])
  const requestRefresh = useCallback(() => setRefresh(v => v + 1), [])
  return {
    data: enabled && budgetState?.identity === identity ? budgetState.data : undefined,
    checking: enabled && (budgetState?.identity !== identity || budgetState.checking),
    requestRefresh,
  }
}

export const ChatStatus = ({ session, streaming = false }: { session?: Session, streaming?: boolean }) => {
  const locale = useSettings(s => s.locale)
  const t = telemetryText[locale]
  const [detail, setDetail] = useState<Detail>()
  const catalog = useModelCatalog()
  const epoch = useNativeProvider(s => s.status?.epoch)
  const binding = session?.modelBinding ?? catalog.defaultRef ?? catalog.legacy
  const connection = catalog.connections.find(c => c.id === binding?.connectionId)
  const contextLimit = binding && (getCatalogModel(catalog, binding)?.contextLimit ?? binding.contextLimit)
  const messages = useMemo(() => session ? getVisibleMessages(session) : [], [session])
  const { total: reportedContext, cache: contextCache } = useMemo(() => contextUsageForMessages(messages), [messages])
  const sample = useComposerMetrics(session?.id)
  const active = sample && messages.at(-1)?.id===sample.replyId ? sample : undefined
  const contextTokens=active?.context??reportedContext
  const estimated=active?.context!==undefined && active.estimated
  const contextCount = useMemo(() => new Intl.NumberFormat(locale), [locale])
  const average = useMemo(() => averageReplyPerformance(messages), [messages]).decodeTokensPerSecond
  const ratio = contextLimit && contextTokens !== undefined ? contextTokens / contextLimit : undefined
  const contextValue = (estimated?'≈':'')+(ratio===undefined&&contextTokens!==undefined
    ? contextCount.format(contextTokens)+' '+t.tokens : contextLabel(locale, ratio))
  const stage=active?.latest
  const rateValue = active?.settled ? speedLabel(locale,active.turnRate) :
    stage ? speedLabel(locale,stage.rate) : speedLabel(locale,average)
  const stageLabel=active?.settled?t.turnAverage:stage?t[stage.phase]:t.average
  const budgetSupported = connection?.kind === 'official' || connection?.kind === 'magpie'
  const identity = JSON.stringify([connection?.id, binding?.modelId, connection?.base, epoch])
  const budget = useBudget(connection?.id, binding?.modelId, identity, !!(budgetSupported && connection?.hasKey))
  const { requestRefresh } = budget
  const previousStream = useRef({ identity, streaming })
  useEffect(() => {
    const previous = previousStream.current
    previousStream.current = { identity, streaming }
    if (previous.identity === identity && previous.streaming && !streaming && connection?.kind === 'magpie') requestRefresh()
  }, [identity, streaming, connection?.kind, requestRefresh])
  const isMagpie = connection?.kind === 'magpie'
  const balances = budget.data?.balances ?? []
  const quotas = budget.data?.quotas ?? []
  const gateway = budget.data?.scope === 'gateway-key'
  const unlimited = isMagpie && gateway && budget.data?.status==='available' && budget.data.unlimited===true && !budget.data.stale
  const budgetTitle = gateway ? gatewayLabel[locale] : quotas.length && balances.length ? t.budget : balances.length || connection?.kind === 'official'
    ? t.balance : isMagpie ? t.quota : t.budget
  const amount = (row: ProviderQuota, n?: number) => n === undefined ? '—'
    : row.unit === 'USD' ? currencyLabel(locale, 'USD', n)
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(n)
  const quotaValue = (row: ProviderQuota) => gateway && row.limit !== undefined
    ? amount(row, row.remaining) + ' / ' + amount(row, row.limit) + (row.unit === 'tokens' ? ' ' + t.tokens : '')
    : row.usedPercent !== undefined
    ? contextLabel(locale, Math.min(1, Math.max(0, 1 - row.usedPercent / 100)))
    : row.remaining !== undefined
      ? row.unit === 'USD' ? currencyLabel(locale, 'USD', row.remaining) : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(row.remaining)} ${t.tokens}`
      : '—'
  const primaryQuotas = gateway ? (['USD', 'tokens'] as const).flatMap(unit => {
    const rows = quotas.filter(row => row.unit === unit).sort((a,b) => (a.remaining ?? Number.MAX_VALUE) - (b.remaining ?? Number.MAX_VALUE))
    return rows.slice(0, 1)
  }) : quotas.slice(0, 2)
  const budgetValue = unlimited ? '∞/∞' : balances.length ? balances.map(row => currencyLabel(locale, row.currency, row.total)).slice(0, 2).join(' · ')
    : quotas.length ? primaryQuotas.map(row => `${periodName(locale, row)} ${quotaValue(row)}`).join(' · ') : '—'
  const checked = dateLabel(locale, budget.data?.stale ? budget.data.reportedAt ?? budget.data.checkedAt : budget.data?.checkedAt)
  const providerLabel = connection?.label ?? binding?.providerLabel
  const close = () => setDetail(undefined)
  return <>
    <div className={styles.bar} aria-label={t.bar} role="group" data-chat-status>
      <button type="button" className={`${styles.metric} ${ratio !== undefined && ratio >= 0.85 ? styles.nearLimit : ''}`}
        aria-label={`${t.context}: ${contextValue}`} aria-haspopup="dialog" onClick={() => setDetail('context')}>
        <ContextRing ratio={ratio} /><span>{contextValue}</span>
      </button>
      <button type="button" className={styles.metric} aria-label={`${stageLabel}: ${rateValue}`}
        data-composer-phase={active?.settled?'turn':stage?.phase} aria-haspopup="dialog" onClick={() => setDetail('speed')}><SpeedGlyph /><span>{rateValue}</span></button>
      <button type="button" className={styles.metric} aria-label={`${budgetTitle}: ${budgetValue}`}
        aria-haspopup="dialog" onClick={() => setDetail('budget')}><WalletGlyph /><span>{budgetValue}</span></button>
    </div>
    {detail === 'context' && <Modal title={t.context} className={styles.panel} closable onClose={close}>
      <dl><div className={styles.line}><dt>{t.context}</dt><dd className={styles.value}>{contextValue}</dd></div>
        {contextTokens !== undefined && <div className={styles.line}><dt>{t.tokens}</dt>
          <dd>{estimated?'≈':''}{contextCount.format(contextTokens)}{contextLimit!==undefined?' / '+contextCount.format(contextLimit):''}</dd></div>}
      </dl>
      <p className={styles.caption}>{t.contextHelp}</p>
      {contextTokens === undefined && <p className={styles.caption}>{t.noData}</p>}
      <dl className={styles.cacheMetrics} aria-label={t.cacheDetail} data-context-cache>
        <div className={styles.line}><dt>{t.cacheHit}</dt><dd>{contextCache ? contextCount.format(contextCache.hit) : '—'}</dd></div>
        <div className={styles.line}><dt>{t.cacheMiss}</dt><dd>{contextCache ? contextCount.format(contextCache.miss) : '—'}</dd></div>
        <div className={styles.line}><dt>{t.cacheRate}</dt><dd className={styles.value}>{contextLabel(locale, contextCache?.rate)}</dd></div>
      </dl>
      <p className={styles.caption}>{contextCache ? t.cacheHelp : t.cacheUnavailable}</p>
    </Modal>}
    {detail === 'speed' && <Modal title={t.speed} className={styles.panel} closable onClose={close}>
      <dl>
        {active&&(['thinking','tool','body'] as const).map(phase=><div className={styles.line} key={phase}>
          <dt>{t[phase]}</dt><dd className={styles.value}>{speedLabel(locale,active.rates[phase])}</dd>
        </div>)}
        {active?.settled&&<div className={styles.line}><dt>{t.turnAverage}</dt><dd className={styles.value}>{rateValue}</dd></div>}
        <div className={styles.line}><dt>{t.average}</dt><dd className={styles.value}>{speedLabel(locale,average)}</dd></div>
      </dl>
      <p className={styles.caption}>{active?t.phaseHelp:t.averageHelp}</p>
      {!active && average === undefined && <p className={styles.caption}>{t.noData}</p>}
    </Modal>}
    {detail === 'budget' && <Modal title={providerLabel && !gateway ? `${providerLabel} · ${budgetTitle}` : budgetTitle} className={styles.panel} closable onClose={close}>
      {balances.length > 0 && <dl>{balances.map(row => <div className={styles.line} key={row.currency}>
        <dt>{row.currency}</dt><dd><strong className={styles.value}>{currencyLabel(locale, row.currency, row.total)}</strong>
          {row.granted !== undefined && <div>{t.granted}: {currencyLabel(locale, row.currency, row.granted)}</div>}
          {row.toppedUp !== undefined && <div>{t.toppedUp}: {currencyLabel(locale, row.currency, row.toppedUp)}</div>}
        </dd></div>)}</dl>}
      {quotas.length > 0 && <dl>{quotas.map((row, i) => <div className={styles.line} key={row.label + i}>
        <dt>{periodName(locale, row)}</dt><dd><strong className={styles.value}>{t.remaining} {quotaValue(row)}</strong>
          {dateLabel(locale, row.resetAt) && <div>{t.reset} {dateLabel(locale, row.resetAt)}</div>}</dd>
      </div>)}</dl>}
      {unlimited&&<dl><div className={styles.line}><dt>{t.remaining}</dt><dd className={styles.value}>∞/∞</dd></div></dl>}
      {!unlimited && !balances.length && !quotas.length && <p className={styles.caption}>{
        !budgetSupported || budget.data?.status === 'unsupported' ? t.unsupported :
          !connection?.hasKey || budget.data?.reason === 'no-key' ? t.noKey :
            budget.checking ? t.loading : t.unavailable
      }</p>}
      {checked && <p className={styles.caption}>{t.checked}: {checked}{budget.data?.stale && (
        locale === 'en-US' ? ' · last known' : locale === 'zh-TW' ? ' · 上次可用資料' : ' · 上次可用数据'
      )}</p>}
      {budget.data?.scope === 'gateway-key' && <p className={styles.caption}>{
        locale === 'en-US' ? 'Gateway key limit, not an upstream plan.' : locale === 'zh-TW'
          ? '這是閘道金鑰的額度，不是上游方案。' : '这是网关密钥的额度，不是上游套餐。'
      }</p>}
      {budgetSupported && connection?.hasKey && <Button variant="outlined" size="s" className={styles.refresh}
        disabled={budget.checking} onClick={budget.requestRefresh}>{t.refresh}</Button>}
    </Modal>}
  </>
}

