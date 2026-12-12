import { create } from 'zustand'
import { downloadNativeUpdate, isAndroid, sendNativeMessage, type UpdateProgress } from './api/nativeBridge.js'
import { observeUpdateReceipt, useAppUpdateWatch } from './appUpdateWatch.js'

export type UpdateResult = {
  state: 'unavailable' | 'busy' | 'available' | 'latest' | 'incompatible' | 'error'
  current?: string
  currentBuild?: string
  version?: string
  build?: string
  minOS?: string
  notes?: string
}
export type UpdateTarget = {version: string; build: string}
export type UpdateError = 'integrity' | 'active' | 'failed'
export type UpdateOffer = UpdateTarget & {notes?: string}

const errorResult: UpdateResult = {state:'error'}
export const useAppUpdateCatalog = create<{offer?:UpdateOffer}>(() => ({}))
let check: Promise<UpdateResult> | undefined
export function checkAppUpdate(): Promise<UpdateResult> {
  if (!check) {
    check = (async () => {
      try {
        const result = await sendNativeMessage({op:'appUpdateCheck'}) as UpdateResult
        return result && ['unavailable','busy','available','latest','incompatible','error'].includes(result.state)
          ? result : errorResult
      } catch { return errorResult }
    })().then(result => {
      if (result.state !== 'error' && result.state !== 'busy') {
        useAppUpdateCatalog.setState({offer:availableOffer(result)})
      }
      return result
    }).finally(() => { check = undefined })
  }
  return check
}

const numericParts = (value?: string) => typeof value === 'string' && /^\d{1,10}(\.\d{1,10}){0,3}$/.test(value)
  ? value.split('.').map(Number) : undefined

function compare(a: number[], b: number[]) {
  for (let i=0; i<Math.max(a.length,b.length); i++) {
    const delta=(a[i]??0)-(b[i]??0)
    if (delta) return delta
  }
  return 0
}

export function isNewerThan(target: UpdateTarget, current?: string, currentBuild?: string) {
  const v=numericParts(target.version), b=numericParts(target.build)
  const cv=numericParts(current), cb=numericParts(currentBuild)
  if (!v || !b || !cv || !cb) return false
  return (isAndroid ? compare(b,cb) : compare(v,cv) || compare(b,cb)) > 0
}

export function availableOffer(result: UpdateResult): UpdateOffer | undefined {
  if (result.state !== 'available' || typeof result.version !== 'string' || typeof result.build !== 'string') return
  const target = {version:result.version,build:result.build}
  if (!isNewerThan(target,result.current,result.currentBuild)) return
  return {...target, notes:typeof result.notes === 'string' ? result.notes.trim().slice(0,4000) : undefined}
}

export const updateKey = ({version,build}:UpdateTarget) => version + ':' + build
export const useAppUpdateTransfer = create<{busy:boolean; handedOff?:string}>(() => ({busy:false}))

// Both entry points use the pinned version, native verification, and the same installer/share handoff.
export async function runAppUpdate(target: UpdateTarget, onProgress: (event:UpdateProgress)=>void):Promise<UpdateError | undefined> {
  if (useAppUpdateTransfer.getState().busy || useAppUpdateWatch.getState().phase === 'pending') return 'active'
  useAppUpdateTransfer.setState({busy:true})
  try {
    const result = await downloadNativeUpdate(target.version,target.build,onProgress)
    if (!observeUpdateReceipt(result)) return 'failed'
    useAppUpdateTransfer.setState({handedOff:updateKey(target)})
    return undefined
  } catch (error) {
    const description = String(error)
    return description.includes('update-integrity') ? 'integrity'
      : description.includes('update-active-work') ? 'active' : 'failed'
  } finally { useAppUpdateTransfer.setState({busy:false}) }
}
