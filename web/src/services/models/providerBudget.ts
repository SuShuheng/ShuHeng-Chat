import { isNative, sendNativeMessage, useNativeProvider } from '../api/nativeBridge.js'

export type ProviderBalance = {
  currency: string
  total?: number
  granted?: number
  toppedUp?: number
}
export type ProviderQuota = {
  label: '5h' | '7d' | 'month' | 'period' | 'account' | 'lifetime' | 'day' | 'week' | 'days' | 'hours'
  usedPercent?: number
  resetAt?: number
  remaining?: number
  limit?: number
  unit?: 'tokens' | 'USD'
  windowHours?: number
  windowDays?: number
}
export type ProviderBudget = {
  kind: 'deepseek' | 'magpie' | 'unsupported'
  status: 'available' | 'unavailable' | 'unsupported'
  scope?: 'provider' | 'gateway-key'
  /** Explicit proof from the authenticated Magpie gateway; never inferred from empty quotas. */
  unlimited?: true
  checkedAt?: number
  reportedAt?: number
  stale?: boolean
  balances?: ProviderBalance[]
  quotas?: ProviderQuota[]
  reason?: 'no-key' | 'not-supported' | 'forbidden' | 'transient' | 'unavailable'
}
const unsupported: ProviderBudget = { kind: 'unsupported', status: 'unsupported', reason: 'not-supported' }
const pending = new Map<string, Promise<ProviderBudget>>()

export function getProviderBudget(connectionId: string, modelId?: string): Promise<ProviderBudget> {
  if (!isNative || !connectionId || connectionId.length > 128) return Promise.resolve(unsupported)
  const epoch = useNativeProvider.getState().status?.epoch
  const id = JSON.stringify([connectionId, modelId, epoch])
  const running = pending.get(id)
  if (running) return running
  const request = sendNativeMessage({ op: 'providerBudget', connectionId, ...(modelId ? { modelId } : {}) })
    .then(result => {
      if (!result || typeof result !== 'object' || epoch !== useNativeProvider.getState().status?.epoch) {
        throw new Error('budget-unavailable')
      }
      const budget = result as ProviderBudget
      if (!['deepseek', 'magpie', 'unsupported'].includes(budget.kind) ||
          !['available', 'unavailable', 'unsupported'].includes(budget.status)) throw new Error('budget-unavailable')
      return budget
    })
    .catch((): ProviderBudget => ({
      kind: connectionId === 'deepseek' ? 'deepseek' : 'magpie', status: 'unavailable', reason: 'unavailable',
    }))
    .finally(() => pending.delete(id))
  pending.set(id, request)
  return request
}
