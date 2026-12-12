import { useSyncExternalStore } from 'react'
import { isNative, useNativeProvider } from '../api/nativeBridge.js'
import type { AssistantMessage } from '../chat/types.js'
import { beginReadAloud, cancelAutoReadAloud, primeReadAloud, registerAutomaticStop } from './readAloud.js'
import { newProseReader } from './spokenProse.js'

// v2 distinguishes an explicit opt-in after the provider disclosure.
const key = 'chat-demo:auto-read-replies-v2'
let enabled = false
try { enabled = localStorage.getItem(key) === 'true' && localStorage.getItem('chat-demo:auto-read-deepseek-consent-v1') === 'yes' } catch { /* storage unavailable */ }
let authorization = 0
const listeners = new Set<() => void>()
let cancelAuthorizedTurn: (() => void) | undefined
export const invalidateAutomaticReadTurns = () => {
  authorization++
  cancelAuthorizedTurn?.()
  cancelAuthorizedTurn=undefined
}
registerAutomaticStop(invalidateAutomaticReadTurns)

export const readAutoReadEnabled = () => enabled
export const subscribeAutoReadEnabled = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const useAutoReadEnabled = () => useSyncExternalStore(subscribeAutoReadEnabled, readAutoReadEnabled, () => false)

export const setAutoReadEnabled = (value: boolean) => {
  if (enabled === value) return
  enabled = value
  invalidateAutomaticReadTurns()
  try { localStorage.setItem(key, String(value)) } catch { /* usable in memory */ }
  if (!value) cancelAutoReadAloud()
  for (const listener of listeners) listener()
}

export const primeAutomaticReplyAudio = () => {
  if (enabled && isNative && useNativeProvider.getState().status?.officialKeyReady) primeReadAloud()
}

type Phase = 'pending' | 'streaming' | 'deferred' | 'completed' | 'cancelled'
export const createAutoReadTurn = (messageId: string, signal: AbortSignal, isActive: () => boolean, onError: () => void) => {
  let state:Phase = 'cancelled'
  let playback: ReturnType<typeof beginReadAloud> | undefined
  const reader = newProseReader()
  // Standalone web has no native official credential vault. Never forward a
  // generic web key to the official TTS service for automatic narration.
  const official = isNative ? useNativeProvider.getState().status : null
  if (!enabled || !isActive() || !official?.officialKeyReady || document.visibilityState==='hidden')
    return { offer() {}, defer() {}, cancel() {} }
  invalidateAutomaticReadTurns()
  const turn=authorization
  state='pending'
  const isAuthorized = () => {
    const current=useNativeProvider.getState().status
    return enabled && turn===authorization && isActive() && !signal.aborted &&
      document.visibilityState!=='hidden' && current?.officialKeyReady===true && current.epoch===official.epoch
  }
  const release = () => {
    signal.removeEventListener('abort',cancel)
    document.removeEventListener('visibilitychange',onVisibility)
    window.removeEventListener('pagehide',cancel)
    unsubscribeProvider()
    if (cancelAuthorizedTurn===cancel) cancelAuthorizedTurn=undefined
  }
  const cancel = () => {
    if(state==='cancelled')return
    state='cancelled'
    if(playback) playback.stop()
    else cancelAutoReadAloud()
    release()
  }
  const onVisibility = () => { if(document.visibilityState==='hidden')cancel() }
  cancelAuthorizedTurn=cancel
  signal.addEventListener('abort',cancel,{once:true})
  document.addEventListener('visibilitychange',onVisibility)
  window.addEventListener('pagehide',cancel,{once:true})
  const unsubscribeProvider=useNativeProvider.subscribe(() => { if(!isAuthorized())cancel() })

  const defer = () => {
    if(state==='streaming') { cancel();return }
    if(state==='pending')state='deferred'
  }
  const offer = (reply: AssistantMessage, final: boolean, firstBlock: number) => {
    if (state==='cancelled' || state==='completed') return
    if (!isAuthorized() || reply.stopReason === 'refusal' || reply.status === 'stopped' || reply.status === 'error') {
      cancel()
      return
    }
    if (final ? (reply.status!=='done' || (reply.stopReason!=='end_turn' && reply.stopReason!=='max_tokens'))
      : reply.stopReason==='tool_use') {
      if(final)cancel()
      else defer()
      return
    }
    if(!final && state==='deferred')return
    // The pipeline passes the start of this model request; previous tool rounds
    // and persisted resume/retry prefixes never become narration candidates.
    let raw=''
    for(const block of reply.blocks.slice(firstBlock)){
      if (block.type!=='text' || block.isTemplate) raw=''
      else raw+=block.text
    }
    const chunks = reader.take(raw, final)
    if(chunks.length && !playback){
      if(!isAuthorized()){cancel();return}
      playback=beginReadAloud(messageId,'auto',onError,()=>isAuthorized()?'':null,release)
      if(!playback){cancel();return}
    }
    if (chunks.length) playback?.enqueue(chunks)
    if (final) {
      state='completed'
      if(playback) playback.complete()
      else {cancelAutoReadAloud();release()}
    } else if (chunks.length) state='streaming'
  }
  return { offer, defer, cancel }
}
