import { useImageSettings } from './imageSettings.js'
import { isAndroid, isNative, sendNativeMessage, sendIOSChatOperation, saveYield, useNativeProvider } from '../api/nativeBridge.js'

export type MagpieImageRequest = {
  model:string
  prompt:string
  n:number
  size?:string
  complexity?:'low'|'medium'|'high'
  background?:'transparent'|'opaque'
  source?:string
  mask?:string
  region?:[number,number,number,number]
}
export type MagpieImageModel = { id:string; name:string }
export type MagpieImageResult = {
  images:Array<{ dataUrl:string; width:number; height:number }>
  usage?:Record<string,unknown>
  partial?:boolean
  unavailableImages?:boolean
}
export const DEFAULT_MAGPIE_IMAGE_MODEL = 'codex/gpt-image-2'
const uncertainCodes = new Set(['image-outcome-uncertain', 'image-timeout', 'image-network', 'image-result-unavailable','image-job-missing','image-interrupted'])
const confirmedCodes = new Set(['image-busy', 'image-not-configured', 'image-invalid', 'image-invalid-source',
  'image-invalid-mask', 'image-rejected', 'image-auth', 'image-quota', 'image-model', 'image-rate', 'image-redirect', 'image-catalog', 'image-export', 'image-not-active', 'image-not-saved'])

export class MagpieImageError extends Error {
  readonly uncertain: boolean
  constructor(readonly code: string) {
    super(code)
    this.name = 'MagpieImageError'
    this.uncertain = uncertainCodes.has(code)
  }
}
const classified = (error: unknown, fallback: string) => {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const code = raw.match(/\bimage-[a-z-]+\b/g)?.find(item => uncertainCodes.has(item) || confirmedCodes.has(item))
  return new MagpieImageError(code ?? fallback)
}
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const raster = /^data:image\/(?:png|jpeg|webp);base64,/
const modelId = (id: unknown): id is string => {
  if (typeof id !== 'string' || id.length > 256 || /\s|[\x00-\x1f\x7f]/.test(id)) return false
  const parts = id.toLowerCase().split('/')
  return parts.length >= 2 && parts.every(Boolean) && !parts.slice(0,-1).some(p => ['group','groups','router','routing'].includes(p))
}
const dimension = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 4096

export async function listMagpieImages(): Promise<MagpieImageModel[]> {
  if (!isNative) throw new MagpieImageError('image-not-configured')
  try {
    const result = await sendNativeMessage({ op:'magpieImageModels' })
    if (!Array.isArray(result)) throw new MagpieImageError('image-catalog')
    return result.filter(row => object(row) && modelId(row.id) && typeof row.name === 'string').map(row => ({
      id:row.id as string, name:(row.name as string).slice(0, 100),
    }))
  } catch (error) { throw classified(error, 'image-catalog') }
}

const decodeImageResult=(result:unknown,n:number):MagpieImageResult=>{
    if (!object(result) || !Array.isArray(result.images) || !result.images.length || result.images.length > 4) {
      throw new MagpieImageError('image-result-unavailable')
    }
    const images: MagpieImageResult['images'] = []
    for (const row of result.images) {
      if (object(row) && typeof row.dataUrl === 'string' && row.dataUrl.length <= 25_165_856 &&
          raster.test(row.dataUrl) && dimension(row.width) && dimension(row.height)) {
        images.push({ dataUrl:row.dataUrl, width:row.width, height:row.height })
      }
    }
    if (!images.length) throw new MagpieImageError('image-result-unavailable')
    return { images, ...(object(result.usage) ? { usage:result.usage } : {}),
      ...(result.partial === true || images.length < n ? { partial:true } : {}),
      ...(result.unavailableImages === true || images.length !== result.images.length || images.length > n ? { unavailableImages:true } : {}) }
}

type ImageReplyState = {state:'pending'|'complete'|'failed'|'unknown'|'missing';result?:unknown;code?:string}
const expectImageState=(value:unknown) => {
  const r=value as ImageReplyState|null
  if(!r || !['pending','complete','failed','unknown','missing'].includes(r.state))throw new MagpieImageError('image-outcome-uncertain')
  return r
}
export const isDurableImageEnabled=()=>isNative&&useNativeProvider.getState().status?.durableImages===true
export const cancelMagpieImage=(jobId:string)=>sendNativeMessage({op:'magpieImageCancel',jobId})
export const acknowledgeMagpieImage=(jobId:string)=>sendNativeMessage({op:'magpieImageAck',jobId})
export async function recoverMagpieImage(jobId:string,n:number,signal?:AbortSignal,initial?:ImageReplyState):Promise<MagpieImageResult>{
  let state=initial
  let failedPolls=0
  for(;;){
    if(signal?.aborted)throw signal.reason
    if(!state){
      try {state=expectImageState(await sendNativeMessage({op:'magpieImagePoll',jobId}));failedPolls=0}
      catch(error){
        if(++failedPolls>=3)throw classified(error,'image-outcome-uncertain')
        await saveYield(400,signal); continue
      }
    }
    if(state.state==='complete')return decodeImageResult(state.result,n)
    if(state.state==='missing')throw new MagpieImageError('image-job-missing')
    if(state.state==='failed')throw classified(state.code,'image-rejected')
    if(state.state==='unknown')throw new MagpieImageError('image-outcome-uncertain')
    state=undefined
    await saveYield(document.visibilityState==='hidden'?1800:620,signal)
  }
}

export async function runMagpieImage(req: MagpieImageRequest, jobId?:string, signal?:AbortSignal): Promise<MagpieImageResult> {
  if (!isNative) throw new MagpieImageError('image-not-configured')
  if (!modelId(req.model) || !req.prompt.trim() || new TextEncoder().encode(req.prompt).byteLength > 20_000 ||
      !Number.isInteger(req.n) || req.n < 1 || req.n > 4) throw new MagpieImageError('image-invalid')
  if (req.source !== undefined && (!raster.test(req.source) || req.source.length > 11_184_840)) {
    throw new MagpieImageError('image-invalid-source')
  }
  if (req.mask !== undefined && (!req.source || !req.mask.startsWith('data:image/png;base64,') || req.mask.length > 11_184_840)) {
    throw new MagpieImageError('image-invalid-mask')
  }
  if (req.region !== undefined && (!req.mask || !Array.isArray(req.region) || req.region.length !== 4 ||
      req.region.some(value => !Number.isInteger(value) || value < 0 || value > 1000) ||
      req.region[0] >= req.region[2] || req.region[1] >= req.region[3])) {
    throw new MagpieImageError('image-invalid-mask')
  }
  try {
    const result = await sendIOSChatOperation({ op:'magpieImageRun', ...(jobId&&{jobId}), model:req.model, prompt:req.prompt, n:req.n,
      ...(!isAndroid && jobId && useImageSettings.getState().backgroundRecovery === true && {backgroundRecovery:true}),
      ...(req.size ? { size:req.size } : {}),
      ...(req.complexity && !req.model.toLowerCase().startsWith('codex/') ? { complexity:req.complexity } : {}),
      ...(req.background ? { background:req.background } : {}),
      ...(req.source ? { source:req.source } : {}), ...(req.mask ? { mask:req.mask } : {}),
      ...(req.region ? { region:req.region } : {}),
    },signal)
    return jobId
      ? await recoverMagpieImage(jobId,req.n,signal,expectImageState(result))
      : decodeImageResult(result,req.n)
  } catch (error) { throw classified(error, 'image-outcome-uncertain') }
}
