import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { ApiError } from '../api/client.js'
import { classifyApiError } from '../api/errors.js'
import { synthesize, TTS_SAMPLE_RATE } from '../api/speech.js'
import { useSettings } from '../settings.js'

export type ReadAloudStatus = 'idle' | 'loading' | 'playing'
type Mode = 'auto' | 'manual'
type ReadAloudState = {
  messageId: string | null
  status: ReadAloudStatus
  mode: Mode | null
}

export const useReadAloud = create<ReadAloudState>(() => ({ messageId: null, status: 'idle', mode: null }))

let primed: AudioContext | null = null
let current: { mode: Mode; stop: () => void } | null = null

const resetPrimed = () => {
  if (primed) void primed.close().catch(() => {})
  primed = null
}

/** Call from an explicit button/submit event for WebKit audio activation. */
export const primeReadAloud = () => {
  if (primed?.state === 'closed') primed = null
  try {
    primed ??= new AudioContext({ sampleRate: TTS_SAMPLE_RATE })
    if (primed.state !== 'running') void primed.resume().catch(() => {})
  } catch { /* report when TTS actually starts */ }
}

let stopAutomaticTurn: (() => void) | undefined
export const registerAutomaticStop = (stop: () => void) => { stopAutomaticTurn=stop }
export const stopReadAloud = () => {
  stopAutomaticTurn?.()
  current?.stop()
  resetPrimed()
}
export const cancelAutoReadAloud = () => {
  resetPrimed()
  if (current?.mode === 'auto') current.stop()
}

/** 16-bit 小端 PCM 转成 Float32；奇数字节留到下一段 */
const toFloat32 = (bytes: Uint8Array) => {
  const samples = new Float32Array(bytes.length >> 1)
  const view = new DataView(bytes.buffer, bytes.byteOffset, samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000
  }
  return samples
}

export const describeReadAloudError = (error: unknown): TranslationMessage | string => {
  if (error instanceof ApiError && error.kind === 'protocol') {
    return error.message
  }
  // 400 表示这段正文服务端无法合成，与其余失败区分开
  if (error instanceof ApiError && error.status === 400) {
    return { key: 'ttsUnavailable' }
  }
  switch (classifyApiError(error)) {
    case 'unauthorized':
      return { key: 'apiKeyInvalidRetry' }
    case 'insufficientBalance':
      return { key: 'insufficientBalance' }
    case 'rateLimited':
      return { key: 'rateLimited' }
    default:
      return { key: 'ttsFailed' }
  }
}

type Playback = { stop: () => void; enqueue: (text: string[]) => void; complete: () => void }

export const beginReadAloud = (
  messageId: string, mode: Mode, onError: (error: unknown) => void,
  authorize?: () => string | null, onFinish?: () => void
): Playback | undefined => {
  // Automatic reading does not displace something explicitly started by the user.
  if (mode === 'auto' && current?.mode === 'manual') return undefined
  current?.stop()

  let context: AudioContext
  try {
    context = (mode === 'auto' ? primed : null) ?? new AudioContext({ sampleRate: TTS_SAMPLE_RATE })
    if (mode === 'auto') primed = null
  } catch (e) {
    onError(e)
    return undefined
  }
  const controller = new AbortController()
  const sources = new Set<AudioBufferSourceNode>()
  const queue: string[] = []
  const {ttsVoice} = useSettings.getState()
  let nextTime = 0
  let pumping = false
  let complete = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let playingTimer: ReturnType<typeof setInterval> | undefined
  const audioStarts = new Map<AudioBufferSourceNode,{start:number,end:number}>()
  const reportAudio = () => {
    if (controller.signal.aborted) return
    const clock=context.currentTime
    const audible=context.state==='running' && [...audioStarts.values()].some(span=>clock>=span.start&&clock<span.end)
    const status=audible?'playing':'loading'
    if(useReadAloud.getState().status!==status)useReadAloud.setState({status})
  }
  const contextChanged = () => {
    reportAudio()
    if(context.state!=='running' && audioStarts.size)stop()
  }

  const stop = () => {
    if (current?.stop !== stop) return
    current = null
    controller.abort()
    queue.length = 0
    clearTimeout(timer)
    clearInterval(playingTimer)
    document.removeEventListener('visibilitychange', checkVisibility)
    context.removeEventListener?.('statechange',contextChanged)
    for (const source of sources) {
      source.onended = null
      try { source.stop() } catch {}
      source.disconnect()
    }
    sources.clear()
    audioStarts.clear()
    void context.close().catch(() => {})
    useReadAloud.setState({messageId:null,status:'idle',mode:null})
    onFinish?.()
  }
  const failed = (error: unknown) => {
    if (current?.stop !== stop) return
    stop()
    onError(error)
  }
  const checkVisibility = () => { if (document.visibilityState === 'hidden') stop() }
  current = {mode,stop}
  context.addEventListener?.('statechange',contextChanged)
  if (mode === 'auto') document.addEventListener('visibilitychange',checkVisibility)
  useReadAloud.setState({messageId,status:'loading',mode})

  const settle = () => {
    if (controller.signal.aborted || sources.size) return
    if (complete && !pumping && !queue.length) stop()
    else useReadAloud.setState({status:'loading'})
  }

  const pump = async () => {
    if (pumping || controller.signal.aborted) return
    pumping = true
    try {
      while (queue.length && !controller.signal.aborted) {
        const text = queue.shift()!
        const arm = (ms:number) => {
          clearTimeout(timer)
          timer=setTimeout(()=>failed(new Error('TTS inactive')),ms)
        }
        arm(4000)
        if(context.state!=='running')await context.resume()
        if (controller.signal.aborted) break
        if (context.state!=='running') throw new Error('TTS audio unavailable')
        const apiKey = authorize ? authorize() : useSettings.getState().apiKey ?? ''
        if(apiKey===null){stop();break}
        arm(35000) // first-byte deadline; this is not a cap on audio duration
        const stream = await synthesize(apiKey,text,ttsVoice,controller.signal)
        const reader = stream.getReader()
        const cancel = () => { void reader.cancel().catch(() => {}) }
        if (controller.signal.aborted) { cancel(); break }
        controller.signal.addEventListener('abort',cancel,{once:true})
        let rest=new Uint8Array(0)
        try {
          for (;;) {
            const {done,value}=await reader.read()
            if(done || controller.signal.aborted) break
            if (value.byteLength) arm(35000)
            if(context.state!=='running'){stop();break}
            const bytes = new Uint8Array(rest.length+value.length)
            bytes.set(rest)
            bytes.set(value,rest.length)
            const samples=toFloat32(bytes)
            rest=bytes.slice(samples.length*2)
            if (!samples.length) continue
            const buffer=context.createBuffer(1,samples.length,TTS_SAMPLE_RATE)
            buffer.copyToChannel(samples,0)
            const source=context.createBufferSource()
            source.buffer=buffer
            source.connect(context.destination)
            const start=Math.max(nextTime,context.currentTime+(sources.size?0:0.1))
            source.onended=()=>{
              sources.delete(source)
              audioStarts.delete(source)
              source.disconnect()
              if(!sources.size){clearInterval(playingTimer);playingTimer=undefined}
              reportAudio()
              settle()
            }
            sources.add(source)
            audioStarts.set(source,{start,end:start+buffer.duration})
            source.start(start)
            playingTimer ??= setInterval(reportAudio,55)
            nextTime=start+buffer.duration
          }
        } finally {
          controller.signal.removeEventListener('abort',cancel)
          reader.releaseLock()
        }
        clearTimeout(timer)
      }
    } catch (e) { failed(e) }
    finally { pumping=false; clearTimeout(timer); settle() }
  }
  return {
    stop,
    enqueue(chunks) {
      if (complete || controller.signal.aborted) return
      // An answer is already bounded by the model response; do not silently
      // discard queued sentences when a long response outruns its audio.
      queue.push(...chunks)
      void pump()
    },
    complete() { complete=true; settle() },
  }
}

export const toggleReadAloud = (messageId: string,text: string,onError:(error:unknown)=>void) => {
  const reading = useReadAloud.getState().messageId
  stopReadAloud()
  if (reading===messageId) return
  const playback=beginReadAloud(messageId,'manual',onError)
  playback?.enqueue([text])
  playback?.complete()
}
