import { diagnosticFeature } from '../diagnosticActions.js'
import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import {
  cancelUpload,
  MAX_COUNT,
  isImage,
  resolveMimeType,
  uploadAttachment,
  validateFiles,
  type UploadTask,
} from '../attachments.js'
import { DocumentError, documentExtension, MINERU_MAX_BYTES, MINERU_SOURCE_LIMIT, parseMinerUDocument, useDocumentParsing, type MinerUMode } from './documentParsing.js'
import type { FileAttachment } from './types.js'
import { clearImageTextCache, EMBED_CHARS, isVisionImage, prepareDraftPDF, validateVisionFiles, VisionFileError, VISION_MAX_PAGES, type VisionPart } from './visionFiles.js'

export type DraftAttachment = {
  /** 本地标识，也是 IndexedDB 原件与上传任务的 key */
  id: string
  file: File
  isImage: boolean
  localVision?: boolean
  mineru?: true
  documentMarkdown?: string
  documentMode?: MinerUMode
  preparedPDF?: VisionPart[]
  pdfBudget?: string
  documentStatus?: 'parsing' | 'ready' | 'error'
  documentError?: TranslationMessage
}

type Draft = { text: string; attachments: DraftAttachment[] }

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

const draftKey='chat-demo:recovery-drafts'
/** Restore recent text drafts after WebKit rebuild. Original file selections remain ephemeral until sent. */
const restoreDrafts=()=>{
  const result=new Map<string|null,Draft>()
  try{
    const v=JSON.parse(localStorage.getItem(draftKey)??'[]')
    if(Array.isArray(v))for(const row of v.slice(0,24)){
      if(Array.isArray(row)&&(row[0]===null||(typeof row[0]==='string'&&row[0].length<192))&&typeof row[1]==='string'&&row[1].length<=48000)
        result.set(row[0],{text:row[1],attachments:[]})
    }
  }catch{/* Ephemeral storage is still usable. */}
  return result
}
export const useDrafts = create<{ drafts: Map<string | null, Draft> }>(() => ({drafts:restoreDrafts()}))
useDrafts.subscribe(({drafts})=>{
  try { localStorage.setItem(draftKey,JSON.stringify([...drafts].filter(([,d])=>d.text).slice(-24).map(([id,d])=>[id,d.text.slice(0,48000)]))) }
  catch{/* A storage quota error must not interfere with typing. */}
})


export const getDraft = (sessionId: string | null): Draft =>
  useDrafts.getState().drafts.get(sessionId) ?? EMPTY_DRAFT

const updateDraft = (sessionId: string | null, update: (draft: Draft) => Draft) =>
  useDrafts.setState((state) => {
    const draft = update(state.drafts.get(sessionId) ?? EMPTY_DRAFT)
    const drafts = new Map(state.drafts)
    if (draft.text || draft.attachments.length > 0) {
      drafts.set(sessionId, draft)
    } else {
      drafts.delete(sessionId)
    }
    return { drafts }
  })

export const setDraftText = (sessionId: string | null, text: string) =>
  updateDraft(sessionId, (draft) => ({ ...draft, text }))

const upload = (attachment: DraftAttachment, apiKey: string) => {
  // 上传任务负责记录错误，输入框的附件卡片展示失败及重试入口。
  void uploadAttachment(
    apiKey,
    attachment.id,
    attachment.file,
    attachment.file.name,
    attachment.isImage
  ).catch(() => {})
}

/** 整批校验通过后才加入草稿并开始上传。 */
export const addDraftFiles = (
  sessionId: string | null,
  files: File[],
  apiKey: string,
  localVision = false,
  mineru: MinerUMode | false = false,
  nativeAttachments = false,
  imageOnly = false,
  vision = localVision
): TranslationMessage | null => {
  if (files.length === 0) {
    return null
  }
  const failed=(message:TranslationMessage)=>{ diagnosticFeature("attachmentAdd","failed"); return message }
  const count = getDraft(sessionId).attachments.length
  const documents = files.filter(file=>mineru && documentExtension(file.name,mineru))
  const local = files.filter(file=>!documents.includes(file) &&
    ((localVision || nativeAttachments) && isVisionImage(file.name) ||
      nativeAttachments && !imageOnly && documentExtension(file.name)==='pdf'))
  const other = files.filter(file=>!documents.includes(file) && !local.includes(file))
  const limit = localVision ? VISION_MAX_PAGES : MAX_COUNT
  if (count + files.length > limit) return failed({key:'uploadMaxFiles',params:{count:limit}})
  if (documents.some(file=>!file.size)) return failed({key:'documentUnreadable'})
  if (documents.some(file=>file.size>MINERU_SOURCE_LIMIT)) return failed({key:'documentPrecisionTooLarge'})
  if (mineru==='light' && documents.some(file=>documentExtension(file.name)!=='pdf' && file.size>MINERU_MAX_BYTES))
    return failed({key:'documentTooLarge'})
  if (local.filter(file=>isVisionImage(file.name)).length + getDraft(sessionId).attachments.filter(item=>item.isImage).length > VISION_MAX_PAGES && nativeAttachments)
    return failed({key:'uploadMaxFiles',params:{count:VISION_MAX_PAGES}})
  const error = (local.length ? validateVisionFiles(local,0) : null) ??
    (other.length ? (localVision || imageOnly ? {key:'uploadUnsupportedFormat' as const} : validateFiles(other,count+documents.length)) : null)
  if (error) return failed(error)
  const added = files.map(
    (file): DraftAttachment => ({
      id: createId(),
      file,
      isImage: local.includes(file) ? isVisionImage(file.name) : !documents.includes(file) && isImage(resolveMimeType(file)),
      ...(documents.includes(file) && mineru ? {mineru:true,documentMode:mineru,documentStatus:'parsing' as const} :
        local.includes(file) ? {localVision:true} : {}),
    })
  )
  updateDraft(sessionId, draft => ({ ...draft, attachments: [...draft.attachments, ...added] }))
  for (const attachment of added) {
    if (attachment.mineru) startDocument(sessionId,attachment)
    else if (!attachment.localVision) upload(attachment,apiKey)
  }
  refreshDraftPDFs(sessionId,vision)
  diagnosticFeature("attachmentAdd")
  return null
}

export const retryDraftAttachment = (
  sessionId: string | null,
  attachmentId: string,
  apiKey: string,
  vision = false
) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (!attachment) return
  diagnosticFeature('attachmentRetry','started')
  if (attachment.mineru) {
    const settings=useDocumentParsing.getState()
    if (settings.enabled && settings.mode===attachment.documentMode) startDocument(sessionId,attachment)
  } else if (isLocalPDF(attachment)) refreshDraftPDFs(sessionId,vision,attachment.id)
  else if (!attachment.localVision) upload(attachment,apiKey)
}

/** 发送按钮和实际提交共用规则：有内容，且全部附件已上传成功。 */
export const prepareDraftMessage = (draft: Draft, tasks: Record<string, UploadTask>, localVision = false, nativeInline = false) => {
  const text = draft.text.trim()
  if (!text && draft.attachments.length === 0) {
    return null
  }
  const files: (FileAttachment & { blob: Blob; preparedPDF?:VisionPart[] })[] = []
  for (const attachment of draft.attachments) {
    const task = tasks[attachment.id]
    if (attachment.mineru ? attachment.documentStatus!=='ready' || !attachment.documentMarkdown :
        attachment.localVision ? !(nativeInline || localVision) ||
          (!attachment.isImage && (attachment.documentStatus!=='ready' || !attachment.preparedPDF ||
            (!localVision && attachment.preparedPDF.some(part=>part.type==='image')))) :
          (localVision && !nativeInline) || task?.status !== 'done' || !task.serverId) {
      return null
    }
    files.push({
      id: attachment.id,
      ...(attachment.mineru && {documentMarkdown:attachment.documentMarkdown}),
      serverId: attachment.mineru || attachment.localVision ? null : task?.status === 'done' ? task.serverId : null,
      ...(attachment.localVision && {localVision:true}),
      name: attachment.file.name,
      size: attachment.file.size,
      isImage: attachment.isImage,
      mimeType: resolveMimeType(attachment.file),
      blob: attachment.file,
      ...(attachment.preparedPDF && {preparedPDF:attachment.preparedPDF}),
    })
  }
  return { text, files }
}

const documentJobs = new Map<string,{controller:AbortController}>()
const isLocalPDF = (item:DraftAttachment) => !!item.localVision && !item.isImage
const updateAttachment = (sessionId:string|null, id:string, update:(item:DraftAttachment)=>DraftAttachment) =>
  updateDraft(sessionId,draft=>({...draft,attachments:draft.attachments.map(item=>item.id===id ? update(item) : item)}))
const cancelDocument = (id:string) => {
  const job = documentJobs.get(id)
  if (!job) return
  documentJobs.delete(id)
  job.controller.abort()
}

const startDocument = (sessionId:string|null,item:DraftAttachment,budget?:{pages:number;chars:number;key:string}) => {
  cancelDocument(item.id)
  const job:{controller:AbortController}={controller:new AbortController()}
  documentJobs.set(item.id,job)
  updateAttachment(sessionId,item.id,current=>({...current,documentStatus:'parsing',documentError:undefined,
    documentMarkdown:undefined,preparedPDF:undefined,pdfBudget:budget?.key}))
  const run = async () => {
    const signal=job.controller.signal
    try {
      const documentMarkdown = item.mineru ? await parseMinerUDocument(item.file,signal,item.documentMode) : undefined
      const preparedPDF = budget ? await prepareDraftPDF(item.file,signal,budget.pages,budget.chars) : undefined
      if (!signal.aborted && documentJobs.get(item.id)===job)
        updateAttachment(sessionId,item.id,current=>({...current,documentStatus:'ready',documentMarkdown,preparedPDF}))
    } catch (error) {
      if (!signal.aborted && documentJobs.get(item.id)===job)
        updateAttachment(sessionId,item.id,current=>({...current,documentStatus:'error',
          documentError:{key:error instanceof DocumentError || error instanceof VisionFileError ? error.key :
            item.mineru ? 'documentUnavailable' : 'localPDFUnreadable'}}))
    } finally {
      if (documentJobs.get(item.id)===job) documentJobs.delete(item.id)
    }
  }
  void run()
}

export const refreshDraftPDFs = (sessionId:string|null, vision:boolean, changed?:string) => {
  const {attachments}=getDraft(sessionId)
  const pdfs=attachments.filter(isLocalPDF)
  if (!pdfs.length) return
  const imageCount=attachments.filter(item=>item.isImage).length
  const pages=vision ? Math.floor(Math.max(0,VISION_MAX_PAGES-imageCount)/pdfs.length) : 0
  const chars=vision ? Math.floor(Math.max(0,EMBED_CHARS-imageCount*2_400_000)/pdfs.length) : 0
  const key=pages+':'+chars
  for (const item of pdfs) {
    if (item.pdfBudget!==key || !item.documentStatus || item.id===changed)
      startDocument(sessionId,item,{pages,chars,key})
  }
}

// Never upload a selected file to a newly selected parser without attaching it again.
useDocumentParsing.subscribe((settings,old)=>{
  if (settings.enabled===old.enabled && settings.mode===old.mode) return
  for (const [sessionId,draft] of useDrafts.getState().drafts)
    for (const item of draft.attachments)
      if (item.mineru && (!settings.enabled || item.documentMode!==settings.mode)) {
        cancelDocument(item.id)
        updateAttachment(sessionId,item.id,current=>({...current,documentStatus:'error',
          documentError:{key:'documentRouteChanged'},documentMarkdown:undefined}))
      }
})

export const removeDraftAttachment = (sessionId: string | null, attachmentId: string, vision = false) => {
  diagnosticFeature('attachmentRemove','started')
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (!attachment) {
    return
  }
  cancelDocument(attachment.id)
  cancelUpload(attachment.id)
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: draft.attachments.filter((item) => item.id !== attachmentId),
  }))
  refreshDraftPDFs(sessionId,vision)
}

/** 发送成功后原件与 serverId 已交给会话，保留上传完成态。 */
export const clearSentDraft = (sessionId: string | null) => {
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

/** 删除会话或替换历史成功后，释放尚未发送的草稿及上传任务。 */
export const clearDraft = (sessionId: string | null) => {
  getDraft(sessionId).attachments.forEach((attachment) => {cancelDocument(attachment.id);cancelUpload(attachment.id)})
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

export const clearAllDrafts = () => {
  clearImageTextCache()
  for (const draft of useDrafts.getState().drafts.values()) {
    draft.attachments.forEach((attachment) => {cancelDocument(attachment.id);cancelUpload(attachment.id)})
  }
  useDrafts.setState({ drafts: new Map() })
}
