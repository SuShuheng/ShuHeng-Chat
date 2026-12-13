import { diagnosticFeature } from '../diagnosticActions.js'
import { create } from 'zustand'
import type { TranslationKey } from '../../i18n/index.js'
import { throwIfAborted } from '../../utils/abort.js'
import { createNativeWorkID, isAndroid, sendNativeMessage } from '../api/nativeBridge.js'

import { attachmentWorkQueue } from './attachmentWork.js'

const minerUQueue = attachmentWorkQueue()

export type MinerUMode = 'light' | 'precise'
const key = 'chat-demo:mineru-documents-v1'
const modeKey = key + ':mode'
const initialMode=():MinerUMode=>{try {return localStorage.getItem(modeKey)==='precise'?'precise':'light'} catch{return 'light'}}
const initial = () => { try { return localStorage.getItem(key) === 'enabled' } catch { return false } }
export const useDocumentParsing = create(() => ({ enabled: initial(), mode:initialMode() }))
export const setDocumentParsing = (enabled: boolean) => {
  diagnosticFeature('documentSettings','started')
  try { localStorage.setItem(key, enabled ? 'enabled' : 'disabled') } catch { /* Session only */ }
  useDocumentParsing.setState({ enabled })
}

export const setMinerUMode = (mode:MinerUMode) => {
  diagnosticFeature('documentSettings','started')
  try { localStorage.setItem(modeKey,mode) } catch { /* Session only */ }
  useDocumentParsing.setState({mode})
}
export const hasMinerUToken = async () =>
  (await sendNativeMessage({op:'mineruTokenStatus'}) as {hasToken?:boolean}|null)?.hasToken===true
export const saveMinerUToken = async (token:string) =>
  (await sendNativeMessage({op:'mineruSaveToken',token}))===true
const lightExtensions = ['pdf','docx','pptx','xls','xlsx']
const preciseExtensions = [...lightExtensions,'doc','ppt']
export const documentAccept=(mode:MinerUMode)=>(mode==='precise'?preciseExtensions:lightExtensions).map(ext=>'.'+ext).join(',')
export const MINERU_MAX_BYTES = 10_000_000
export const MINERU_SOURCE_LIMIT = 200_000_000
export const DOCUMENT_MAX_CHARS = 120_000
export const documentExtension = (name: string, mode:MinerUMode='light') => {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()
  return ext && (mode==='precise'?preciseExtensions:lightExtensions).includes(ext) ? ext : undefined
}

const failures: Record<string, TranslationKey> = {
  invalid: 'uploadUnsupportedFormat', tooLarge: 'documentTooLarge', tooManyPages: 'documentTooManyPages',
  unreadable: 'documentUnreadable', rateLimit: 'documentRateLimit', timedOut: 'documentTimedOut',
  resultTooLarge: 'documentResultTooLarge', noText: 'documentNoText', locked:'localPDFLocked',
  cannotCompress:'documentCompressFailed', tooManyParts:'documentTooManyParts',
  preciseTooLarge:'documentPrecisionTooLarge', precisePages:'documentPrecisionPages',
  tokenRequired:'documentTokenRequired', tokenRejected:'documentTokenRejected', invalidResult:'documentInvalidResult',
  stagingFailed:'documentStagingFailed', submitFailed:'documentSubmitFailed', uploadFailed:'documentUploadFailed',
  pollFailed:'documentPollFailed', resultFailed:'documentDownloadFailed', noConnection:'documentNetworkFailed',
  processingFailed:'documentProcessingFailed',
  uploadSignatureRejected:'documentUploadSignature', uploadExpired:'documentUploadExpired',
  uploadRedirect:'documentUploadRedirect', uploadEndpoint:'documentUploadEndpoint',
  uploadForbidden:'documentUploadForbidden', uploadServerError:'documentUploadServerError',
  uploadNotConfirmed:'documentUploadNotConfirmed', uploadHTTP:'documentUploadHTTP',
}
export class DocumentError extends Error {
  constructor(readonly key: TranslationKey) { super(key) }
}
const serialize = async (blob:Blob) => {
  const data = new Uint8Array(await blob.arrayBuffer())
  const parts:string[] = []
  for (let offset=0;offset<data.length;offset+=8192)
    parts.push(String.fromCharCode(...data.subarray(offset, offset+8192)))
  return btoa(parts.join(''))
}

export const parseMinerUDocument = async (file: File, signal: AbortSignal, mode:MinerUMode='light') => minerUQueue(signal, async () => {
  const extension = documentExtension(file.name,mode)
  if (!extension || !file.size) throw new DocumentError('uploadUnsupportedFormat')
  if (file.size > MINERU_SOURCE_LIMIT) throw new DocumentError('documentPrecisionTooLarge')
  if (mode==='light' && extension!=='pdf' && file.size>MINERU_MAX_BYTES) throw new DocumentError('documentTooLarge')
  throwIfAborted(signal)
  const id = createNativeWorkID()
  const cancel = () => { void sendNativeMessage({op:'cancelMinerUDocument', id}).catch(()=>{}) }
  signal.addEventListener('abort', cancel, {once:true})
  // Android's native parser always reads a staged file, even for small light-mode uploads.
  const staged = isAndroid || mode==='precise' || file.size>1_048_576
  let done=false
  const call = async <T,>(obj:object) => {
    throwIfAborted(signal)
    return await sendNativeMessage(obj) as T
  }
  try {
    let body: string | undefined
    if(mode==='precise' && (await call<{hasToken?:boolean}|null>({op:'mineruTokenStatus'}))?.hasToken!==true)
      throw new DocumentError('documentTokenRequired')
    if(staged) {
      if(await call({op:'stageMinerUDocument',id,size:file.size})!==true)throw new DocumentError('documentStagingFailed')
      const step=512*1024
      for(let offset=0;offset<file.size;offset+=step) {
        const bytes=await serialize(file.slice(offset,offset+step))
        throwIfAborted(signal)
        if(await call({op:'appendMinerUDocument',id,offset,body:bytes})!==true)throw new DocumentError('documentStagingFailed')
      }
    } else body=await serialize(file)
    throwIfAborted(signal)
    const reply = await call<{markdown?:unknown;error?:unknown}|undefined>({
      op:'parseMinerUDocument',id,extension,...(body!==undefined&&{body}),
      ...(mode==='precise'&&{mode})
    })
    throwIfAborted(signal)
    if (typeof reply?.markdown !== 'string' || !reply.markdown.trim()) {
      const key = typeof reply?.error === 'string' && Object.hasOwn(failures,reply.error) ? failures[reply.error] : 'documentUnavailable'
      throw new DocumentError(key)
    }
    if (reply.markdown.length > DOCUMENT_MAX_CHARS) throw new DocumentError('documentResultTooLarge')
    done=true
    return reply.markdown
  } finally {
    signal.removeEventListener('abort', cancel)
    if(staged&&!done&&!signal.aborted)cancel()
  }
})
