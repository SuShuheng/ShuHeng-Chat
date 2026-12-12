import type { TranslationMessage } from '../../i18n/index.js'
import { addDraftFiles } from './drafts.js'
import { rasterAsset } from './imageHistorySources.js'
import { conversationRoute, useChatStore } from './store.js'
import { chatRasterBlob } from './visionFiles.js'

/** Attach a copy of the specifically chosen image to the active chat's next
 * draft. This performs no upload; the regular send path owns provider routing. */
export async function quoteChatImage(
  sessionId: string, load: () => Promise<Blob | undefined>,
): Promise<{error: TranslationMessage} | {added: boolean}> {
  let invalidated=false
  const active = () => {
    const state=useChatStore.getState()
    return !invalidated && state.activeId===sessionId && !state.importingHistory
  }
  if (!active()) return {added:false}
  const unsubscribe=useChatStore.subscribe((state,previous)=>{
    if (state.activeId!==previous.activeId || state.importingHistory) invalidated=true
  })
  try {
    const blob=await load()
    if (!active()) return {added:false}
    const asset=blob && await rasterAsset(blob)
    const original=asset && chatRasterBlob(asset.dataUrl,8)
    if (!active()) return {added:false}
    if (!original) return {error:{key:'uploadParseFailed'}}
    const extension=original.type==='image/jpeg'?'jpg':original.type==='image/webp'?'webp':'png'
    const supportsVision=conversationRoute(sessionId)?.supportsVision===true
    const error=addDraftFiles(sessionId,[new File([original],'image-reference.'+extension,{type:original.type})],
      '',supportsVision,false,true,true)
    return error ? {error} : {added:true}
  } catch {
    return active() ? {error:{key:'uploadParseFailed'}} : {added:false}
  } finally {
    unsubscribe()
  }
}
