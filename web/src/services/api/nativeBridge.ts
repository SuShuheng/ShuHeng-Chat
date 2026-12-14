import { create } from 'zustand'

export type NativeStatus = {
  ready: boolean
  officialKeyReady: boolean
  registry?: boolean
  durableImages?: boolean
  durableChat?: boolean
  iosTurnLease?: boolean
  attachmentSources?: boolean
  base?: string
  epoch: string
  mode: 'official' | 'custom'
  format: 'messages' | 'completions' | 'responses'
  model: string
}
type NativeEvent = {
  id?: string
  type: 'status' | 'response' | 'data' | 'end' | 'error' | 'updateProgress' | 'previewEvicted'
  status?: NativeStatus | number
  contentType?: string
  data?: string
  message?: string
  bytes?: number
  total?: number
  bytesPerSecond?: number
  verifying?: boolean
  token?: string
}
// A parsed terminal title frame is success, not a user cancellation. Let the
// bounded title socket reach EOF without generating a needless gateway 499.
const finishedTitleBodies = new WeakSet<ReadableStream<Uint8Array>>()
export const markTitleTerminal = (response:Response) => {
  if(response.body)finishedTitleBodies.add(response.body)
}
type WindowWithBridge = Window & {
  webkit?: { messageHandlers?: { seekDeck?: { postMessage: (value: object) => Promise<unknown> } } }
  seekDeckAndroid?: boolean
  seekDeckReceive?: (event: NativeEvent) => void
}
const win = typeof window === 'undefined' ? undefined : window as WindowWithBridge
const handler = win?.webkit?.messageHandlers?.seekDeck
export const isNative = handler !== undefined
export const isAndroid = win?.seekDeckAndroid === true
export const useNativeProvider = create<{ status: NativeStatus | null }>(() => ({ status: null }))

export type UpdateProgress = {bytes:number;total:number;bytesPerSecond?:number} | {verifying:true}
const updateDownloads = new Map<string,(sample:UpdateProgress)=>void>()
const active = new Map<string, (event: NativeEvent) => void>()
const previewEvicted = new Set<(id:string,token:string)=>void>()
export const onPreviewEvicted=(listener:(id:string,token:string)=>void)=>{
  previewEvicted.add(listener)
  return ()=>previewEvicted.delete(listener)
}
const send = (obj: object) => {
  if (!handler) return Promise.reject(new Error('Native bridge unavailable.'))
  return handler.postMessage(obj)
}

// Report only event categories. Browser error messages, stacks and URLs can carry private data.
if (win && isNative) {
  const report = (kind:'error'|'rejection') => { void send({op:'diagnosticScriptFault',kind}).catch(()=>{}) }
  win.addEventListener('error',()=>report('error'))
  win.addEventListener('unhandledrejection',()=>report('rejection'))
}

export const revealSettingSecret=(field:'official'|'activeCustom'|'connection'|'mineru', connectionId?:string)=>
  send({op:'settingsRevealSecret',field,...(connectionId&&{connectionId})}) as Promise<string>
export const sendNativeMessage = send

const update = (value: unknown) => {
  const s = value as Partial<NativeStatus> | null
  if (s && typeof s.ready === 'boolean' && typeof s.model === 'string' && typeof s.epoch === 'string' &&
      (s.mode === 'official' || s.mode === 'custom') &&
      (s.format === 'messages' || s.format === 'completions' || s.format === 'responses')) {
    useNativeProvider.setState({ status: {
      ...s as NativeStatus,
      officialKeyReady: s.officialKeyReady === true ||
        (s.officialKeyReady === undefined && s.mode === 'official' && s.ready),
    } })
  }
}

if (win && isNative) {
  win.seekDeckReceive = (event) => {
    if (event.type === 'status') update(event.status)
    else if (event.type==='previewEvicted') {
      if(typeof event.id==='string'&&typeof event.token==='string'&&/^[a-f0-9]{24}$/.test(event.token))
        for(const listener of previewEvicted)listener(event.id,event.token)
    } else if (event.type==='updateProgress' && event.id) {
      const listener=updateDownloads.get(event.id)
      if(!listener) return
      if(event.verifying===true) listener({verifying:true})
      else if(typeof event.bytes==='number' && Number.isSafeInteger(event.bytes) &&
        typeof event.total==='number' && Number.isSafeInteger(event.total) && event.bytes>=0 && event.bytes<=event.total && event.total>0){
        const speed=event.bytesPerSecond
        listener({bytes:event.bytes,total:event.total,...(typeof speed==='number' && Number.isFinite(speed) && speed>=0 && {bytesPerSecond:speed})})
      }
    } else if (event.id) active.get(event.id)?.(event)
  }
}

export const initNative = async (onStatus: (status: NativeStatus | null) => void) => {
  if (!isNative) return
  useNativeProvider.subscribe(state => onStatus(state.status))
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      update(await send({ op: 'status' }))
      return
    } catch {
      await new Promise(resolve => setTimeout(resolve, 120 * (attempt + 1)))
    }
  }
}
export type ProviderDraft = {
  mode: NativeStatus['mode']
  format: NativeStatus['format']
  officialModel: string
  customModel: string
  base: string
}
export type ProviderConfig = ProviderDraft & { hasKey: boolean }

export const getKeyDeviceLabel = () => send({ op: 'keyDeviceLabel' }) as Promise<string>
export const getProviderConfig = () => send({ op: 'providerConfig' }) as Promise<ProviderConfig>
export const getProviderKeyStatus = (draft: ProviderDraft) =>
  send({ ...draft, op: 'providerKeyStatus' }) as Promise<{ hasKey: boolean }>
export const saveProviderConfig = (draft: ProviderDraft, secret: string) =>
  send({ ...draft, op: 'providerSave', secret }) as Promise<ProviderConfig>

export const saveOfficialKey = (draft: ProviderDraft, secret: string) =>
  send({ ...draft, mode: 'official', op: 'providerSave', officialKeyOnly: true, secret }) as Promise<ProviderConfig>

export const setNativeAppearance = (preference: 'light' | 'dark' | 'system') =>
  send({ op: 'appearance', preference })

export const requestNativeLocation = (requestPermission=false) => send({ op: 'location', requestPermission })

export const updateNativeDisplayLocale = (preference: 'auto' | 'zh-CN' | 'zh-TW' | 'en-US') =>
  send({ op: 'displayLocale', preference })

export const createNativeWorkID = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const h = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-')
}

export const downloadNativeUpdate = async (version:string,build:string,onProgress:(sample:UpdateProgress)=>void) => {
  const id=createNativeWorkID()
  updateDownloads.set(id,onProgress)
  try {return await send({op:'appUpdateDownload',version,build,id})}
  finally{updateDownloads.delete(id)}
}

export type NativeTarget = { connectionId: string; modelId: string; format: NativeStatus['format']; epoch?: string }

export type NativeSearchGateway = Omit<NativeTarget,'modelId'> & {modelId?:never}

// Only a successfully accepted foreground turn can opt its own stream
// into hidden polling. Native rechecks the lease on every hidden read.
const iosTurns = new WeakMap<AbortSignal,string>()
export const bindIOSChatTurn = (signal:AbortSignal,id:string) => { iosTurns.set(signal,id) }
export const waitForIOSChatTurn = async (signal?:AbortSignal) => {
  const turnId=signal ? iosTurns.get(signal) : undefined
  if (!turnId) return
  while (document.visibilityState==='hidden') {
    if(signal?.aborted)throw signal.reason
    const ready=await send({op:'iosTurnStatus',turnId}).catch(()=>false)
    if(ready===true)return
    await saveYield(550,signal)
  }
}
class NativeBridgeReplyTimeout extends Error {}

// A stalled WebView callback is not proof a native POST was rejected. Bound the
// wait, but reconnect by reading the same request ID, never by reposting it.
const bridgeAnswer = <T>(request:Promise<T>, signal:AbortSignal|undefined, maxWaitMs:number) => new Promise<T>((resolve,reject)=>{
  let finished=false
  const complete=(receive:()=>void)=>{
    if(finished)return
    finished=true
    window.clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
    receive()
  }
  const abort=()=>complete(()=>reject(signal?.reason??new DOMException('Aborted','AbortError')))
  const timer=window.setTimeout(()=>complete(()=>reject(new NativeBridgeReplyTimeout('native-bridge-reply-timeout'))),maxWaitMs)
  request.then(value=>complete(()=>resolve(value)),error=>complete(()=>reject(error)))
  if(signal?.aborted)abort()
  else signal?.addEventListener('abort',abort,{once:true})
})
export const sendIOSChatOperation = async (message:object, signal?:AbortSignal, replyTimeoutMs?:number):Promise<unknown> => {
  const turnId=signal ? iosTurns.get(signal) : undefined
  const post=(value:object)=>{
    const response=send(value)
    return replyTimeoutMs===undefined?response:bridgeAnswer(response,signal,replyTimeoutMs)
  }
  if(!turnId)return post(message)
  for (;;) {
    await waitForIOSChatTurn(signal)
    if(signal?.aborted)throw signal.reason
    const result=await post({...message,turnId})
    if(!result||typeof result!=='object'||!('iosTurnPaused' in result)||result.iosTurnPaused!==true)return result
    // Retry only the native pre-acceptance rejection. Transport errors or
    // missing callbacks do not imply the provider request wasn't accepted.
    await saveYield(550,signal)
  }
}
export const nativeFetch = async (url: string, init: RequestInit, purpose?: 'deepSeekSearch' | 'magpieSearch' | 'turnTitle', target?: NativeTarget | NativeSearchGateway, durableId?:string) => {
  const status = useNativeProvider.getState().status
  const route = new URL(url).pathname
  const officialTool = purpose === 'deepSeekSearch' || route === '/v1/tools/asr' || route === '/v1/tools/tts' || route.startsWith('/anthropic/v1/files')
  if (!status || (target?.epoch !== undefined && target.epoch !== status.epoch) || (officialTool ? !status.officialKeyReady : !target && !status.ready))
    throw new Error('请先在服务商设置中配置接口。')
  const headers = new Headers(init.headers)
  let bytes: Uint8Array = new Uint8Array()
  let contentType = headers.get('Content-Type') ?? ''
  if (init.body != null) {
    if (typeof init.body === 'string') bytes = new TextEncoder().encode(init.body)
    else if (init.body instanceof FormData) {
      const response = new Response(init.body)
      contentType = response.headers.get('Content-Type') ?? ''
      bytes = new Uint8Array(await response.arrayBuffer())
    } else throw new Error('不支持的请求内容。')
  }
  if (bytes.byteLength > 20 * 1024 * 1024) throw new Error('这份安装包单次最多发送 20 MiB。')
  const pieces: string[] = []
  for (let start = 0; start < bytes.length; start += 8192)
    pieces.push(String.fromCharCode(...bytes.subarray(start, start + 8192)))
  const body = btoa(pieces.join(''))
  const id = durableId ?? createNativeWorkID()
  const signal = init.signal
  if (signal?.aborted) throw signal.reason

  if (durableId) {
    // Native retains this stream when WebKit goes away. Never repeat this request here.
    try {
      await sendIOSChatOperation({op:'request', id, route, purpose:'default', durableChat:true, method:init.method ?? 'POST',
        format:target?.format ?? status.format, epoch:status.epoch, ...(target && {target:{connectionId:target.connectionId,modelId:target.modelId}}),
        contentType, filesBeta:headers.has('anthropic-beta'), body}, signal ?? undefined, 5000)
    } catch(error) {
      if(signal?.aborted) {
        void cancelNativeChat(id).catch(()=>{})
        throw error
      }
      // Other bridge failures may still represent explicit rejection. Try the
      // read-only lookup first; if there is no accepted job, show that error.
      return recoverNativeResponse(id,signal??undefined,error)
    }
    return recoverNativeResponse(id, signal ?? undefined)
  }

  return new Promise<Response>((resolve, reject) => {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined
    let complete = false
    let receivedHeaders = false
    const finish = (error?: unknown, cancel = false) => {
      if (complete) return
      complete = true
      active.delete(id)
      signal?.removeEventListener('abort', abort)
      if (cancel) void send({ op: 'cancel', id }).catch(() => {})
      if (error !== undefined) {
        if (!receivedHeaders) reject(error)
        else { try { controller?.error(error) } catch {} }
      } else if (receivedHeaders) {
        try { controller?.close() } catch {}
      } else reject(new Error('连接没有返回 HTTP 响应。'))
    }
    const abort = () => finish(signal?.reason ?? new DOMException('Aborted', 'AbortError'), true)
    const stream = new ReadableStream<Uint8Array>({
      start(c) { controller = c },
      cancel() { finish(undefined, !(purpose==='turnTitle' && finishedTitleBodies.has(stream) && !signal?.aborted)) },
    })
    active.set(id, event => {
      try {
        if (event.type === 'response' && typeof event.status === 'number') {
          const resp = new Response([204,205,304].includes(event.status) ? null : stream,
            { status: event.status, headers: { 'Content-Type': event.contentType ?? '' } })
          receivedHeaders = true
          resolve(resp)
        } else if (event.type === 'data' && event.data) {
          controller?.enqueue(Uint8Array.from(atob(event.data), c => c.charCodeAt(0)))
        } else if (event.type === 'end') finish()
        else if (event.type === 'error') finish(new Error(event.message ?? '网络请求失败。'))
      } catch (e) { finish(e, true) }
    })
    signal?.addEventListener('abort', abort, { once: true })
    void sendIOSChatOperation({op:'request', id, route, purpose:purpose ?? 'default', method:init.method ?? 'GET', format:target?.format ?? status.format, epoch:status.epoch,
      ...(target && {target:{connectionId:target.connectionId,...(target.modelId&&{modelId:target.modelId})}}),
      contentType, filesBeta:headers.has('anthropic-beta'), body},signal ?? undefined).catch(e => finish(e, true))
  })
}


export const saveYield = (ms:number, signal?:AbortSignal) => new Promise<void>((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return}
  const cancel=()=>{clearTimeout(timer);reject(signal?.reason)}
  const timer=window.setTimeout(()=>{signal?.removeEventListener('abort',cancel);resolve()},ms)
  signal?.addEventListener('abort',cancel,{once:true})
})

export const cancelNativeChat = (id:string) => send({op:'cancel',id})
export const acknowledgeNativeChat = (id:string) => send({op:'chatContinuityAck',id})
export const recoverNativeResponse = (id:string, signal?:AbortSignal, submitFailure?:unknown):Promise<Response> => new Promise((resolve,reject)=>{
  let output:ReadableStreamDefaultController<Uint8Array>|undefined
  let readyForData:(()=>void)|undefined
  let header=false
  let ended=false
  let cursor=0
  let retries=0
  let reconnectSince:number|undefined
  let paused=false
  let reconnectNoted=false
  const c=performance
  const noteReplay=(kind:'replayPaused'|'replayResumed'|'replayMissing'|'replayInvalidCursor'|'replayBridgeFailed')=>{
    void send({op:'diagnosticStream',kind}).catch(()=>{})
  }
  const markPause=()=>{
    if(!paused){paused=true;noteReplay('replayPaused')}
    reconnectSince=undefined
    retries=0
  }
  const turnId = signal ? iosTurns.get(signal) : undefined
  const isHidden=()=>!isAndroid && document.visibilityState==='hidden'
  const cleanup=()=>signal?.removeEventListener('abort',abort)
  const finish=(error?:unknown)=>{
    if(ended)return
    ended=true
    cleanup()
    readyForData?.()
    if(error!==undefined){
      if(!header)reject(error)
      else {try{output?.error(error)}catch{/* already closed */}}
    } else if(header){ try{output?.close()}catch{/* already closed */} }
    else reject(new Error('No saved response.'))
  }
  const abort=()=>{
    void cancelNativeChat(id).catch(()=>{})
    finish(signal?.reason??new DOMException('Aborted','AbortError'))
  }
  const stream=new ReadableStream<Uint8Array>({
    start(c){output=c},
    pull(){readyForData?.()},
    cancel(){/* Ending the parser after message_stop is not a cancellation of the request. */ finish()},
  })
  // Limit the readable queue to one decoded chunk. If a terminal error follows
  // data in the same native page, deliver every queued byte before raising it.
  const demand=async()=>{
    while(!ended && (output?.desiredSize??1)<=0){
      await new Promise<void>(resume=>{readyForData=resume})
      readyForData=undefined
    }
  }
  const retry=async(reason:'replayMissing'|'replayBridgeFailed')=>{
    if(ended)return false
    const now=c.now()
    if(isHidden())reconnectSince=undefined
    else reconnectSince??=now
    const limit=submitFailure!==undefined && !(submitFailure instanceof NativeBridgeReplyTimeout)?9_000:35_000
    if(!isHidden() && reconnectSince!==undefined && now-reconnectSince>=limit){
      noteReplay(reason)
      const reasonError=submitFailure instanceof NativeBridgeReplyTimeout ? undefined : submitFailure
      await demand()
      finish(!header && reasonError instanceof Error?reasonError:new Error('background-chat-unavailable'))
      return false
    }
    if(!reconnectNoted){reconnectNoted=true;noteReplay('replayPaused')}
    try {await saveYield(Math.min(3000,300*2**Math.min(4,retries++)),signal)}
    catch(error){finish(error);return false}
    return !ended
  }
  if(signal?.aborted){abort();return}
  signal?.addEventListener('abort',abort,{once:true})
  void (async()=>{
    while(!ended){
      if(isHidden() && !turnId){
        markPause()
        try{await saveYield(500,signal)}catch(error){finish(error)}
        continue
      }
      await demand()
      if(ended)return
      const hidden=isHidden()
      let page:{state?:string;events?:NativeEvent[];cursor?:number}|null
      try{
        page=await bridgeAnswer(send({op:'chatContinuityPoll',id,cursor,...(hidden&&turnId&&{hidden,turnId})}),signal,4000) as typeof page
      }catch(error){
        if(ended)return
        if(signal?.aborted){finish(error);return}
        if(!await retry('replayBridgeFailed'))return
        continue
      }
      if(ended)return
      if(page?.state==='paused'){
        markPause()
        try{await saveYield(500,signal)}catch(error){finish(error)}
        continue
      }
      if(page?.state==='gap'){
        // A rebuilt WebView cannot safely parse a stream whose earliest frames
        // have left the replay window. Keep its locally stored partial reply.
        noteReplay('replayMissing')
        await demand()
        finish(new Error('background-chat-unavailable'))
        return
      }
      if(!page||page.state==='missing'){
        if(!await retry('replayMissing'))return
        continue
      }
      // Android's native journal uses "running"; iOS uses "pending".
      if((page.state!=='pending'&&page.state!=='running'&&page.state!=='done')||!Array.isArray(page.events)||!Number.isSafeInteger(page.cursor)||
         page.cursor!==cursor+page.events.length){
        noteReplay('replayInvalidCursor')
        await demand()
        finish(new Error('background-chat-unavailable'))
        return
      }
      if(paused||reconnectNoted){paused=false;reconnectNoted=false;noteReplay('replayResumed')}
      reconnectSince=undefined
      retries=0
      try{
        for(const event of page.events){
          if(ended)return
          if(event.type==='response'&&typeof event.status==='number'&&!header){
            const response=new Response([204,205,304].includes(event.status)?null:stream,
              {status:event.status,headers:{'Content-Type':event.contentType??''}})
            header=true;resolve(response)
          } else if(event.type==='data'&&header&&event.data){
            await demand()
            if(ended)return
            output?.enqueue(Uint8Array.from(atob(event.data),ch=>ch.charCodeAt(0)))
          } else if(event.type==='end')finish()
          else if(event.type==='error'){
            await demand()
            finish(new Error(event.message??'background-chat-interrupted'))
          }
        }
      }catch(error){await demand();finish(error);return}
      if(ended)return
      // A later poll confirms this offset only after local processing. Keep
      // one ordered reader per socket even across transient bridge failures.
      cursor=page.cursor!
      if(page.state==='done'){finish();return}
      if(!page.events.length)try{await saveYield(isHidden()?900:130,signal)}catch(error){finish(error)}
    }
  })()
})
