import { isNative, sendNativeMessage, useNativeProvider } from '../api/nativeBridge.js'
import type { ProviderQuota } from './providerBudget.js'
import {
  billingDay, billingModel, billingNumber, billingMetricKeys, readBillingMetrics,
  type BillingMetrics, type BillingPeriod,
} from './billingFields.js'

const statuses = ['available', 'unavailable', 'unsupported'] as const
const reasons = ['no-key', 'not-supported', 'unavailable', 'forbidden', 'transient', 'unscoped'] as const
const quotaLabels: NonNullable<ProviderQuota['label']>[] = ['5h', '7d', 'month', 'period', 'account', 'lifetime', 'day', 'week', 'days', 'hours']
const rowStatuses = ['success', 'failed', 'error', 'ok', 'cancelled', 'completed', 'pending'] as const
export type BillingStatus = typeof statuses[number]
export type BillingReason = typeof reasons[number]
export type BillingRow = BillingMetrics & { day: string; model: string; status?: string | number }
export type BillingSummary = BillingMetrics & {calls:number; unpriced?:number}
export type BillingPage = {
  status: BillingStatus
  reason?: BillingReason
  rows: BillingRow[]
  quotas: ProviderQuota[]
  hasMore: boolean
  nextOffset?: number
  summary?: BillingSummary
  received: number
  dropped: boolean
  total?: number
}

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const offline = (reason: BillingReason = 'unavailable'): BillingPage =>
  ({status: 'unavailable', reason, rows: [], quotas: [], hasMore: false, received: 0, dropped: false})
const quota = (raw: unknown): ProviderQuota[] => {
  const value = object(raw)
  const label = quotaLabels.find(label => label === value?.label)
  if (!value || !label) return []
  const unit = value.unit === 'USD' || value.unit === 'tokens' ? value.unit : undefined
  const data: ProviderQuota = {label, unit}
  for (const key of ['limit', 'remaining', 'usedPercent', 'windowDays', 'windowHours', 'resetAt'] as const) {
    const n = billingNumber(value[key])
    if (n !== undefined && (key !== 'resetAt' || n <= 8_640_000_000_000_000)) data[key] = n
  }
  return [data]
}
export const billingPageSize = 25
export const maxBillingOffset = 1000
export function parseMagpieBilling(raw: unknown, offset = 0): BillingPage {
  const value = object(raw)
  const status = statuses.find(status => status === value?.status)
  if (!value || !status) return offline()
  const reason = reasons.find(reason => reason === value.reason)
  const quotas = Array.isArray(value.quotas) ? value.quotas.slice(0, 12).flatMap(quota) : []
  if (status !== 'available') return {...offline(reason), status, quotas}
  if(value.summary!==undefined) {
    const raw=object(value.summary)
    const calls=billingNumber(raw?.calls,true)
    if(!raw||calls===undefined||offset!==0||value.hasMore===true||!Array.isArray(value.rows)||value.rows.length!==0)return offline()
    const unpriced=billingNumber(raw.unpriced,true)
    const summary:BillingSummary={calls,...readBillingMetrics(raw)}
    if(unpriced!==undefined&&unpriced<=calls)summary.unpriced=unpriced
    if(summary.unpriced===undefined||(calls>0&&summary.unpriced===calls))delete summary.costUsd
    return {status:'available',rows:[],quotas,hasMore:false,summary,received:0,dropped:false}
  }
  if (status === 'available' && (!Array.isArray(value.rows) || typeof value.hasMore !== 'boolean')) return offline()
  const received = Array.isArray(value.rows) ? value.rows.length : 0
  const rows = Array.isArray(value.rows) ? value.rows.slice(0, billingPageSize).flatMap((raw): BillingRow[] => {
    const row = object(raw)
    const day = billingDay(row?.day)
    if (!row || !day) return []
    const code = typeof row.status === 'number' && row.status >= 100 && row.status <= 599 && Number.isInteger(row.status) ? row.status : undefined
    const status = code ?? rowStatuses.find(status => status === row.status)
    return [{day, model: billingModel(row.model) ?? '[unknown]', status, ...readBillingMetrics(row)}]
  }) : []
  const expectedOffset = offset + billingPageSize
  const nextOffset = value.hasMore === true && expectedOffset < maxBillingOffset &&
    (value.nextOffset === undefined || value.nextOffset === expectedOffset) ? expectedOffset : undefined
  return {status, reason, rows, quotas, received, hasMore: value.hasMore === true, nextOffset,
    total: billingNumber(value.total, true), dropped: value.partial === true || rows.length < received}
}

export async function getMagpieBilling(period: BillingPeriod, offset: number): Promise<BillingPage> {
  if (!isNative) return {...offline('not-supported'), status: 'unsupported'}
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= maxBillingOffset || offset % billingPageSize !== 0) return offline()
  const epoch = useNativeProvider.getState().status?.epoch
  try {
    const page = await sendNativeMessage({op: 'magpieBillingRead', period, ...(offset ? {offset} : {})})
    return epoch === useNativeProvider.getState().status?.epoch ? parseMagpieBilling(page, offset) : offline()
  } catch { return offline('transient') }
}

export const aggregateBilling = (rows: BillingRow[]): BillingMetrics & {calls: number} => {
  const totals: BillingMetrics & {calls: number} = {calls: rows.length}
  if (rows.length) for (const key of billingMetricKeys) {
    if (rows.every(row => row[key] !== undefined)) {
      const sum = rows.reduce((acc, row) => acc + (row[key] ?? 0), 0)
      const valid = billingNumber(sum, key !== 'costUsd')
      if (valid !== undefined) totals[key] = valid
    }
  }
  return totals
}
export const groupBillingRows = (rows: BillingRow[], identity: (row: BillingRow) => string) => {
  const groups = new Map<string, BillingRow[]>()
  for (const row of rows) {
    const key = identity(row)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

// Only native-confirmed, complete, first-page emptiness represents zero usage.
export const emptyBillingPeriod = (page: BillingPage | null, offset = 0) =>
  offset === 0 && page?.status === 'available' && !page.summary &&
  page.received === 0 && !page.rows.length && !page.hasMore && !page.dropped

export const knownCost = (rows: BillingRow[]) => {
  const priced = rows.filter(row => row.costUsd !== undefined)
  return {value: priced.length ? billingNumber(priced.reduce((sum,row)=>sum + row.costUsd!,0)) : undefined, count: priced.length}
}

// Read one logical result set, without fetching in parallel or retaining any
// raw ledger response. Never mix a new credential or changed totals into it.
export async function getMagpieBillingHistory(period:BillingPeriod, isCurrent:()=>boolean,
  onPage:(page:BillingPage)=>void):Promise<BillingPage|null> {
  let page=await getMagpieBilling(period,0)
  if(!isCurrent())return null
  if(page.status!=='available'||page.summary)return page
  const rows=page.rows.slice()
  let received=page.received, dropped=page.dropped
  const total=page.total
  while(page.nextOffset!==undefined){
    onPage({...page,rows:rows.slice(),received,dropped,nextOffset:undefined})
    const next=await getMagpieBilling(period,page.nextOffset)
    if(!isCurrent())return null
    // A privilege error discards the whole dataset, not just the current page.
    if(next.status!=='available'){
      if(next.reason!=='transient')return next
      return {...page,rows,received,dropped:true,nextOffset:undefined}
    }
    if(next.summary||next.total!==total)return {...page,rows,received,dropped:true,nextOffset:undefined}
    rows.push(...next.rows)
    received+=next.received
    dropped ||= next.dropped
    page=next
  }
  return {...page,rows,received,dropped}
}
