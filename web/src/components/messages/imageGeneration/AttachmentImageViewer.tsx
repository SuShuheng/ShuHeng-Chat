import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { isNative, sendNativeMessage } from '../../../services/api/nativeBridge.js'
import { quoteChatImage } from '../../../services/chat/quoteImage.js'
import { useTranslate } from '../../../i18n/index.js'
import { loadFile } from '../../../services/chat/db.js'
import { getFileViewType } from '../../../services/attachments.js'
import type { FileAttachment } from '../../../services/chat/types.js'
import { ImageGlyph } from './ImageGlyph.js'
import { useImageLabels } from './labels.js'
import { useImageViewport } from './useImageViewport.js'
import { useViewerLabels } from './viewerLabels.js'
import styles from './ImageReply.module.css'

// Preserve the IndexedDB original (including alpha and full resolution).
const nativeRaster = /^image\/(?:png|jpeg|webp)$/
const readDataURL = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

export function AttachmentImageViewer({ file, url, sessionId, onClose }: {
  file: FileAttachment; url: string; sessionId: string; onClose: () => void
}) {
  const t = useImageLabels(), l = useViewerLabels(), translate = useTranslate()
  const dialog = useRef<HTMLDialogElement>(null)
  const {pointerProps,imageProps,view,zoom,reset} = useImageViewport(() => {})
  const [busy,setBusy] = useState(false)
  const [status,setStatus] = useState<string>()
  const [error,setError] = useState<string>()
  const type = getFileViewType(file.name)

  useEffect(() => {
    const node = dialog.current
    if (node && !node.open) node.showModal()
    return () => { if (node?.open) node.close() }
  }, [])

  const download = () => {
    // For formats not accepted by Photos or large files, WKDownload opens
    // the iOS share sheet for the original so the user can save to Files.
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    document.body.append(link)
    link.click()
    link.remove()
    if (!isNative) setStatus(l.downloading)
  }
  const transfer = async (share: boolean) => {
    if (busy) return
    setBusy(true); setStatus(undefined); setError(undefined)
    try {
      const original = await loadFile(file.id)
      if (!original) throw new Error('File unavailable')
      const blob = original.slice(0, original.size, type)
      if (isNative && nativeRaster.test(type) && blob.size <= 18 * 1024 * 1024) {
        try {
          const dataUrl = await readDataURL(blob)
          await sendNativeMessage({op: share ? 'exportGeneratedImage' : 'saveGeneratedImage', dataUrl})
          if (!share) setStatus(l.saved)
        } catch (cause) {
          if (String(cause).includes('image-photos-denied')) setError(l.photosDenied)
          else if (String(cause).includes('image-export')) download()
          else throw cause
        }
      } else if (!isNative && share) {
        const item = new File([blob],file.name,{type})
        if (navigator.canShare?.({files:[item]})) await navigator.share({files:[item]})
        else download()
      } else download()
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError(share ? l.shareFailed : t.saveFailed)
    } finally { setBusy(false) }
  }

  return createPortal(<dialog className={styles.dialog} ref={dialog} aria-label={t.open + '：' + file.name}
    data-attachment-viewer onCancel={event => {event.preventDefault();onClose()}}>
    <div className={styles.gallery} data-attachment="true" data-checker={type!=='image/jpeg'}>
      <div className={styles.viewport} data-photo-stage {...pointerProps}>
        <img src={url} alt={file.name} draggable={false} {...imageProps}/>
      </div>
      <header className={styles.header}>
        <button type="button" className={styles.circle} aria-label={t.close} onClick={onClose}><ImageGlyph name="close"/></button>
        <span className={styles.counter} title={file.name} data-attachment-name>{file.name}</span>
        <div className={styles.headerActions}>
          <button type="button" className={styles.circle} disabled={busy} aria-label={t.save}
            onClick={()=>void transfer(false)}><ImageGlyph name="save"/></button>
          <button type="button" className={styles.share} disabled={busy} onClick={()=>void transfer(true)}>{l.share}</button>
        </div>
      </header>
      <div className={styles.pager} data-image-viewer-zoom role="group" aria-label={l.zoom}>
        {isNative&&type!=='image/svg+xml'&&<button className={styles.share} type="button" disabled={busy}
          onClick={async()=>{
            setBusy(true); setStatus(undefined); setError(undefined)
            try {
              const result=await quoteChatImage(sessionId,async()=>{
                const original=await loadFile(file.id)
                if (!original) return undefined
                return original.type ? original : original.slice(0,original.size,file.mimeType||type)
              })
              if ('error' in result) setError(translate(result.error.key,result.error.params))
              else if (result.added) onClose()
            } finally {setBusy(false)}
          }}>{l.quote}</button>}
        <button className={styles.circle} type="button" aria-label={t.zoomOut} disabled={view.scale<=1} onClick={()=>zoom(1/1.35)}><ImageGlyph name="minus"/></button>
        <button className={styles.circle} type="button" aria-label={t.reset} disabled={view.scale<=1} onClick={reset}><ImageGlyph name="reset"/></button>
        <button className={styles.circle} type="button" aria-label={t.zoomIn} disabled={view.scale>=6} onClick={()=>zoom(1.35)}><ImageGlyph name="plus"/></button>
      </div>
      {status || error ? <div className={styles.toast} role={error?'alert':'status'}>{error??status}</div> : null}
    </div>
  </dialog>,document.body)
}
