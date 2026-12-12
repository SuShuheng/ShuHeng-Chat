import { tokensForBilling, type BillingCounts } from './billing.js'
import type { Message } from './types.js'

type CacheUsage = { hit: number; miss: number; rate?: number }
type ContextUsage = { total?: number; cache?: CacheUsage }

const isMainModelCall = (purpose?: string) => purpose === undefined || purpose === 'prompt-assistance'
const cacheUsage = (counts?: BillingCounts): CacheUsage | undefined => {
  if (!counts?.cacheKnown) return
  // Billing keeps cache writes separate; write tokens are still non-hit input for the hit rate.
  const hit = counts.cacheHit
  const miss = counts.cacheMiss + counts.cacheWrite
  const input = hit + miss
  return { hit, miss, rate: input > 0 ? hit / input : undefined }
}

// Pass only the selected message path. Context remains the last reported total;
// the cache rows describe only the newest recorded main request, even if unavailable.
export const contextUsageForMessages = (messages: readonly Message[]): ContextUsage => {
  let foundMain = false
  let cache: CacheUsage | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.role !== 'assistant' || !message.billing) continue
    for (let j = message.billing.length - 1; j >= 0; j--) {
      const call = message.billing[j]!
      if (!isMainModelCall(call.purpose)) continue
      const counts = tokensForBilling(call.usage)
      if (!foundMain) {
        cache = cacheUsage(counts)
        foundMain = true
      }
      if (counts) return { total: counts.total, cache }
    }
  }
  return { cache }
}
