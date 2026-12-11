import { create } from 'zustand'
import { isNative, sendNativeMessage } from './api/nativeBridge.js'

type LocalUpdate = {
  phase: 'idle' | 'pending' | 'confirmed' | 'expired'
  current?: string
  currentBuild?: string
  deadlineMs?: number
}

export const useAppUpdateWatch = create<LocalUpdate>(() => ({ phase: 'idle' }))
let revision = 0
let inFlight = false
let timer: number | undefined
let observing = false
let watchID = 0

function cancelTimer() {
  if (timer !== undefined) window.clearTimeout(timer)
  timer = undefined
}

function schedule() {
  cancelTimer()
  const state = useAppUpdateWatch.getState()
  if (!observing || document.hidden || state.phase !== 'pending' || state.deadlineMs === undefined) return
  const remaining = state.deadlineMs - Date.now()
  if (remaining <= 0) {
    useAppUpdateWatch.setState({ phase: 'expired', deadlineMs: undefined })
    return
  }
  timer = window.setTimeout(() => {
    timer = undefined
    if (!document.hidden) void refresh()
  }, Math.min(2000, remaining))
}

export function observeUpdateReceipt(value: unknown): boolean {
  const s = value as LocalUpdate | null
  if (!s || !['idle', 'pending', 'confirmed', 'expired'].includes(s.phase)) return false
  if (s.phase === 'pending' && (typeof s.deadlineMs !== 'number' || !Number.isFinite(s.deadlineMs))) return false
  revision++
  const deadlineMs = s.phase === 'pending' ? s.deadlineMs : undefined
  useAppUpdateWatch.setState({
    phase: s.phase,
    current: typeof s.current === 'string' ? s.current : undefined,
    currentBuild: typeof s.currentBuild === 'string' ? s.currentBuild : undefined,
    deadlineMs,
  })
  schedule()
  return true
}

async function refresh() {
  if (inFlight || !observing) return
  inFlight = true
  const token = revision
  const scope = watchID
  try {
    const state = await sendNativeMessage({ op: 'appUpdateLocalStatus' })
    if (observing && scope === watchID && token === revision) observeUpdateReceipt(state)
  } catch {
    // A transient bridge fault never marks installation as succeeded.
  } finally {
    if (scope === watchID) {
      inFlight = false
      if (observing) schedule()
    }
  }
}

export function startAppUpdateWatch() {
  if (!isNative) return
  observing = true
  void refresh()
  const resume = () => {
    if (document.hidden) cancelTimer()
    else if (useAppUpdateWatch.getState().phase === 'pending') void refresh()
  }
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('focus', resume)
  window.addEventListener('pageshow', resume)
  return () => {
    observing = false
    watchID++
    inFlight = false
    revision++
    cancelTimer()
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('focus', resume)
    window.removeEventListener('pageshow', resume)
  }
}
