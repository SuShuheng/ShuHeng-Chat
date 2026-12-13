export type BillingPeriod = 'all' | 'today' | '7d' | '30d' | `${string}..${string}`
export const billingDateRange = (from:string, to:string): BillingPeriod|undefined =>
  billingDay(from) && billingDay(to) && from >= '2000-01-01' && from <= to ? `${from}..${to}` : undefined
export const billingInPeriod = (day:string, period:BillingPeriod):boolean => {
  if (!period.includes('..')) return true
  const [from,to] = period.split('..')
  return day >= (from ?? '') && day <= (to ?? '')
}
export const billingMetricKeys = ['input', 'output', 'cacheRead', 'cacheWrite', 'costUsd'] as const
export type BillingMetrics = Partial<Record<typeof billingMetricKeys[number], number>>
export const billingModel = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,95}$/.test(value)
    && !/(?:\/\/|::|:\d|(?:^|\/)(?:https?|wss?|ftp|file|mailto|data):|(?:^|[./-])(?:localhost|local|lan)(?:$|[./-])|(?:\d{1,3}\.){3}\d{1,3}|(?:^|\/)(?:[a-z0-9-]+\.)+[a-z]{2,}(?:$|[/:])|(?:sk|key|bearer|token|ghp|gho|github_pat)[_-][A-Za-z0-9_-]{6,})/i.test(value)
    && !/(?:bearer|api[._:-]?key|access[._:-]?token|authorization)|(?:^|[./_:-])(?:key|token|secret|sk|ghp|gho|github_pat)(?:[./_:-]|$)/i.test(value)
    ? value : undefined
export const billingDay = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : undefined
export const billingNumber = (value: unknown, integer = false): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER && (!integer || Number.isSafeInteger(value)) ? value : undefined
export const readBillingMetrics = (value: Record<string, unknown>): BillingMetrics => {
  const result: BillingMetrics = {}
  for (const metric of billingMetricKeys) {
    const checked = billingNumber(value[metric], metric !== 'costUsd')
    if (checked !== undefined) result[metric] = checked
  }
  return result
}

// Magpie ledger "in" is the uncached portion. Read and write are disjoint
// prompt components; reasoning is already part of output, not a fifth bucket.
// https://pkg.go.dev/github.com/yetone/magpie/internal/usage#Record
export const magpieTotalTokens = ({input,output,cacheRead,cacheWrite}:BillingMetrics):number|undefined => {
  if(input===undefined||output===undefined||cacheRead===undefined||cacheWrite===undefined)return undefined
  return billingNumber(input+output+cacheRead+cacheWrite,true)
}
export const summarizeMagpieTokens = (rows:readonly BillingMetrics[]) => {
  let total=0,count=0
  for(const row of rows){
    const value=magpieTotalTokens(row)
    if(value!==undefined){total+=value;count++}
  }
  return {value:count?billingNumber(total,true):undefined,count}
}
