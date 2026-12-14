import {AgentLockHint} from '../messages/AgentProgress.js'
import {DraftModePicker} from './DraftModePicker.js'
import {useAgentPreferences} from '../../services/chat/agentPreferences.js'
import { isNative, useNativeProvider } from '../../services/api/nativeBridge.js'
import clsx from 'clsx'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconStopFill16 } from '../base/icons.js'
import { ComposerChoice, Plus } from './ComposerChoice.js'
import { useCustomSearch } from '../../services/chat/customSearchSetting.js'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { resolveSearchPlan, useSearchRouting } from '../../services/chat/searchRouting.js'
import { claimMagpieSearchDisclosure } from '../../services/chat/magpieSearchDisclosure.js'
import { useSettings } from '../../services/settings.js'
import { useModelCatalog } from '../../services/models/catalog.js'
import { useIsMobile } from '../../app/viewport.js'
import { canSendToConversation, conversationRoute, registryEnabled, sendMessage, stopReply, useChatStore } from '../../services/chat/store.js'
import {
  addDraftFiles,
  EMPTY_DRAFT,
  getDraft,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  refreshDraftPDFs,
  useDrafts,
} from '../../services/chat/drafts.js'
import { hasImageCommand, stripImageCommand, IMAGE_COMMAND } from '../../services/chat/imageJobs.js'
import { ImageCommandPill } from './ImageCommandPill.js'
import { documentAccept, documentExtension, MINERU_MAX_BYTES, MINERU_SOURCE_LIMIT, useDocumentParsing } from '../../services/chat/documentParsing.js'
import { isVisionImage, VISION_ACCEPT, VISION_MAX_FILE_MB, VISION_MAX_PAGES } from '../../services/chat/visionFiles.js'
import { primeAutomaticReplyAudio } from '../../services/speech/autoRead.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { IconButton } from '../base/IconButton.js'
import { ensureApiKey, openSettings } from '../settings/settingsDialogState.js'
import { DragMask, useFileDrop } from './DragMask.js'
import { showToast } from '../base/toastState.js'
import { ACCEPT, getUploadPurpose, MAX_COUNT, MAX_SIZE_MB, MAX_USER_DATA_SIZE_MB, resolveMimeType, useUploads } from '../../services/attachments.js'
import { DraftAttachments } from './DraftAttachments.js'
import { AttachmentSourceMenu } from './AttachmentSourceMenu.js'
import { pickNativeAttachments, type AttachmentSource, type PickedFile } from '../../services/api/pickAttachment.js'
import { useVoiceInput } from './useVoiceInput.js'
import { VoiceButton } from './VoiceButton.js'
import { Spectrum } from './Spectrum.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './ChatInput.module.css'

/** 输入框：自适应高度的文本框 + 文件 + 模型和思考等级 + 语音输入 + 发送 / 停止 */
export const ChatInput = memo(function ChatInput({ sessionId }: { sessionId: string | null }) {
  // 切换目标时释放录音、转写和 DOM 状态；文字与附件由草稿服务保留。
  return <Input key={sessionId === null ? 'new' : `session:${sessionId}`} sessionId={sessionId} />
})

const IMAGE_MODE_ACCEPT = '.jpg,.jpeg,.png,.webp'
const isManualImage = hasImageCommand
const manualHasPrompt = (text: string) => stripImageCommand(text).trim().length > 0

const Input = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const draft = useDrafts((state) => state.drafts.get(sessionId) ?? EMPTY_DRAFT)
  const { text, attachments } = draft
  const setText = (value: string) => setDraftText(sessionId, value)
  const streaming = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.streaming, sessionId)
  )
  const importingHistory = useChatStore((state) => state.importingHistory)
  const isMobile = useIsMobile()
  const officialSearch = useSettings((state) => state.search)
  const customSearch = useCustomSearch((state) => state.enabled)
  const legacyCustom = useNativeProvider((state) => state.status?.mode === 'custom')
  useModelCatalog()
  const connections = useModelCatalog(s=>s.connections)
  const searchRouting = useSearchRouting()
  const legacyModel = useNativeProvider(s=>s.status?.model)
  const registry = registryEnabled()
  const route = conversationRoute(sessionId)
  const custom = registry ? route?.kind !== 'official' : legacyCustom
  const visual = route?.supportsVision === true
  const nativeFiles = isNative
  const localVision = !!custom && visual
  const imageAvailable = useModelCatalog(state => state.connections.some(c => c.kind === 'magpie' && c.hasKey))
  const parsingEnabled = useDocumentParsing(s=>s.enabled)
  const mineru = isNative && parsingEnabled
  const documentMode = useDocumentParsing(s=>s.mode)
  const imageMode = isManualImage(text)
  useEffect(() => { refreshDraftPDFs(sessionId,visual) },[sessionId,visual])
  const editorValue = stripImageCommand(text)
  const [suggest,setSuggest] = useState(false)
  const [composing,setComposing] = useState(false)
  useEffect(()=>{
    const dismiss=()=>setSuggest(false)
    document.addEventListener('seekdeck:leave-chat',dismiss)
    return ()=>document.removeEventListener('seekdeck:leave-chat',dismiss)
  },[])
  const commands = suggest && !composing && !imageMode && editorValue.startsWith('/') &&
    '/image'.startsWith(editorValue.toLowerCase())
  const {anchorRef,floatingRef,position}=useAnchoredPosition<HTMLDivElement,HTMLDivElement>(commands,
    {side:'top',align:'start',clampToViewport:true,offset:8,maxHeight:76,minSpace:48})
  useDismiss(commands,[anchorRef,floatingRef],()=>setSuggest(false))
  useEffect(()=>{
    if(!commands) return
    const cancel=(e:Event)=>{e.preventDefault();setSuggest(false)}
    document.addEventListener('seekdeck:android-back',cancel)
    return ()=>document.removeEventListener('seekdeck:android-back',cancel)
  },[commands])
  const pickCommand = () => {
    setSuggest(false)
    setText(IMAGE_COMMAND+' ')
    textareaRef.current?.focus({preventScroll:true})
  }
  const setEditor = (value:string) => {
    setSuggest(true)
    // Keep the existing internal command representation, intent and approval path.
    const next = !composing ? value.replace(/^\/image(?=[\s:：])/i, IMAGE_COMMAND) : value
    setText(imageMode ? IMAGE_COMMAND + ' ' + value : next)
  }
  const draftReady = useUploads((state) => (!imageMode || (imageAvailable && manualHasPrompt(text) && attachments.every(item=>item.isImage))) &&
    prepareDraftMessage(draft, state.tasks, visual, nativeFiles || imageMode) !== null)
  const officialKeyReady = useNativeProvider(state => state.status?.officialKeyReady === true)
  const search = custom ? customSearch : officialSearch
  const plan = resolveSearchPlan(searchRouting, connections,
    {connectionId:route?.connectionId,official:!custom,model:route?.modelId??legacyModel}, officialKeyReady)
  const magpieSearch = plan.kind==='magpie'
  const canSearch = !isNative || (plan.kind==='magpie' ? Boolean(plan.gateway) : officialKeyReady)
  useEffect(() => {
    if (isNative && magpieSearch && canSearch && search && claimMagpieSearchDisclosure()) {
      showToast({ key: 'magpieSearchDisclosure' })
    }
  }, [magpieSearch, canSearch, search])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const attachmentSources = useNativeProvider(state=>state.status?.attachmentSources===true)
  const activePicker = useRef<AbortController | null>(null)
  const [picking,setPicking]=useState(false)
  const pickerContext = JSON.stringify([sessionId, route?.connectionId,route?.modelId, visual,
    imageMode,imageAvailable,mineru,documentMode,officialKeyReady,importingHistory])
  const pickerContextRef = useRef(pickerContext)
  pickerContextRef.current = pickerContext
  useLayoutEffect(()=>()=>{activePicker.current?.abort()},[pickerContext])
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const acceptFiles = (files: File[]) => {
    if (!files.length || useChatStore.getState().importingHistory) return
    if (imageMode) {
      if (!imageAvailable) { openSettings('image'); return }
      if (files.some(file => !/^image\/(?:png|jpeg|webp)$/i.test(resolveMimeType(file)))) {
        showToast({ key: 'uploadUnsupportedFormat' })
        return
      }
    } else {
      if(mineru && files.some(file=>documentExtension(file.name,'precise')&&!documentExtension(file.name,documentMode))) {
        showToast({key:'documentLegacyNeedsPrecision',type:'error'});return
      }
      const other = files.filter(file=>
        !(mineru && documentExtension(file.name,documentMode)) &&
        !(nativeFiles && (isVisionImage(file.name) || documentExtension(file.name)==='pdf')))
      if (other.length && (custom ? true : registry ? !officialKeyReady : !ensureApiKey())) {
        if (custom) showToast({key:'uploadUnsupportedFormat',type:'error'})
        return
      }
    }
    const error = addDraftFiles(sessionId, files, useSettings.getState().apiKey ?? '', custom || imageMode,
      mineru && !imageMode ? documentMode : false,nativeFiles,imageMode,visual)
    if (error) {
      showToast(error)
    }
  }
  const retryFile = useCallback(
    (id: string) => {
      if (useChatStore.getState().importingHistory) return
      const item=getDraft(sessionId).attachments.find(item=>item.id===id)
      if (item && (item.localVision || item.mineru || (!custom && (registry ? officialKeyReady : ensureApiKey()))))
        retryDraftAttachment(sessionId,id,useSettings.getState().apiKey ?? '',visual)
    },
    [sessionId, custom, registry, officialKeyReady, visual]
  )
  const removeFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory) removeDraftAttachment(sessionId,id,visual)
    },
    [sessionId,visual]
  )
  const dragging = useFileDrop(acceptFiles)

  /** 转写结果插入到光标处，并把光标移到插入内容之后 */
  const voice = useVoiceInput((transcript) => {
    const textarea = textareaRef.current
    const raw = getDraft(sessionId).text
    const current = stripImageCommand(raw)
    const start = textarea?.selectionStart ?? current.length
    const end = textarea?.selectionEnd ?? current.length
    setText((hasImageCommand(raw) ? IMAGE_COMMAND + " " : "") + current.slice(0, start) + transcript + current.slice(end))
    requestAnimationFrame(() => {
      textarea?.focus({ preventScroll: true })
      textarea?.setSelectionRange(start + transcript.length, start + transcript.length)
    })
  })

  // 欢迎页导入后会话 ID 不变，不能依赖卸载取消语音；订阅开始事件也覆盖快速完成的导入。
  const cancelVoice = voice.cancel
  useEffect(
    () =>
      useChatStore.subscribe((state, previous) => {
        if (state.importingHistory && !previous.importingHistory) {
          cancelVoice()
        }
      }),
    [cancelVoice]
  )

  // 移动端录音时用频谱替代输入框内容
  const recording = voice.status === 'recording'

  // 排队、上传中或上传失败的附件都留在输入框，全部上传成功后才能发送
  const locked=useChatStore(s=>!!sessionId&&s.sessionCache[sessionId]?.agentMode===true)
  const agents=useAgentPreferences(s=>s.enabled)
  const canSend = (!locked||agents) && !picking && !importingHistory && !streaming && voice.status === 'idle' && draftReady

  const send = () => {
    if (!imageMode && /^\/image$/i.test(editorValue)) { pickCommand(); return }
    const nextDraft = getDraft(sessionId)
    const manual = isManualImage(nextDraft.text)
    if (
      activePicker.current || streaming || useChatStore.getState().importingHistory ||
      voice.status !== 'idle' ||
      (manual && !manualHasPrompt(nextDraft.text)) ||
      (manual && nextDraft.attachments.some(item=>!item.isImage)) ||
      !prepareDraftMessage(nextDraft, useUploads.getState().tasks, visual, nativeFiles || manual)
    ) {
      return
    }
    if (manual && !imageAvailable) { openSettings('image'); return }
    // 文本与上传完成态由提交动作读取最新快照，不使用上一次渲染的草稿。
    if (registry && !canSendToConversation(sessionId)) {
      if (!route || route.kind !== 'official') openSettings('conversation')
      else openSettings('provider')
      return
    }
    if (!registry && !ensureApiKey()) return
    stopReadAloud()
    if (!sendMessage(sessionId)) return
    primeAutomaticReplyAudio()
    if (isMobile) {
      textareaRef.current?.blur()
    } else {
      textareaRef.current?.focus()
    }
  }

  const attachmentAccept = imageMode ? IMAGE_MODE_ACCEPT :
    [mineru ? documentAccept(documentMode) : '', nativeFiles || localVision ? VISION_ACCEPT : '',
      !custom && (!registry || officialKeyReady) ? (mineru ? ACCEPT.split(',').filter(ext=>
        !documentExtension('file'+ext,'precise')).join(',') : ACCEPT) : '']
      .filter(Boolean).join(',')
  const chooseAttachment = async (source:AttachmentSource) => {
    if (activePicker.current || useChatStore.getState().importingHistory) return
    if (!canOpenAttachments()) return
    const context = pickerContext
    const controller=new AbortController()
    activePicker.current=controller
    setPicking(true)
    try {
      const preflight = (files:ReadonlyArray<Omit<PickedFile,'id'>>) => {
        const extensionAllowed = (name:string) => attachmentAccept.split(',').some(token =>
          token.startsWith('.') && name.toLowerCase().endsWith(token))
        const current = getDraft(sessionId).attachments
        const limit = custom || imageMode ? VISION_MAX_PAGES : MAX_COUNT
        if (current.length+files.length>limit) throw new Error('attachment-too-large')
        if (current.filter(item=>item.isImage).length+files.filter(file=>isVisionImage(file.name)).length>VISION_MAX_PAGES)
          throw new Error('attachment-too-large')
        let total = 0
        for (const file of files) {
          if (!extensionAllowed(file.name)) throw new Error('attachment-unsupported')
          const image = isVisionImage(file.name)
          const generic = !file.type || file.type==='application/octet-stream'
          if ((source!=='files' && !image) || (!generic && image!==file.type.startsWith('image/')))
            throw new Error('attachment-unsupported')
          if (imageMode && !generic && !/^image\/(?:png|jpeg|webp)$/i.test(file.type))
            throw new Error('attachment-unsupported')
          const document = !imageMode && mineru && documentExtension(file.name,documentMode)
          const largest = document ? documentMode==='light' && document!=='pdf' ? MINERU_MAX_BYTES : MINERU_SOURCE_LIMIT
            : (image || documentExtension(file.name)==='pdf' ? VISION_MAX_FILE_MB
              : getUploadPurpose(file.name,false)==='user_data' ? MAX_USER_DATA_SIZE_MB : MAX_SIZE_MB)*1024*1024
          total+=file.size
          if (file.size>largest || total>MINERU_SOURCE_LIMIT) throw new Error('attachment-too-large')
        }
      }
      const selected = await pickNativeAttachments(source,source==='files'?attachmentAccept:'image/*',controller.signal, preflight)
      if (!controller.signal.aborted && pickerContextRef.current===context) {
        preflight(selected)
        acceptFiles(selected)
      }
    }catch(error){
      if(!controller.signal.aborted){
        const reason=error instanceof Error?error.message:String(error)
        showToast({type:'error',key:
          reason.includes('attachment-camera-denied')?'attachmentCameraDenied':
          reason.includes('attachment-camera-unavailable')?'attachmentCameraUnavailable':
          reason.includes('attachment-too-large')?'attachmentPickerTooLarge':
          reason.includes('attachment-unsupported')?'uploadUnsupportedFormat':'attachmentPickerFailed'})
      }
    }finally{
      if (activePicker.current===controller) {
        activePicker.current=null
        setPicking(false)
      }
    }
  }
  const canOpenAttachments = () => {
    if (imageMode) { if (!imageAvailable) openSettings('image'); return imageAvailable }
    if (nativeFiles || mineru || custom && localVision) return Boolean(attachmentAccept)
    if (registry && !officialKeyReady) { openSettings('provider'); return false }
    return !custom && (registry || ensureApiKey())
  }
  const openFiles = () => { if (canOpenAttachments()) fileInputRef.current?.click() }
  const attachmentButton = (onClick:()=>void) => <IconButton
    size="m" tone="primary" icon={<Plus />} tooltip={t('uploadFile')}
    disabled={(!imageMode && !nativeFiles && custom && !localVision && !mineru) || importingHistory}
    onClick={onClick} />

  return (
    <div
      ref={anchorRef} data-glass-composer className={clsx(styles.wrapper, sessionId === null ? styles.home : styles.session)}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          textareaRef.current?.focus({ preventScroll: true })
        }
      }}
    >
      <AgentLockHint id={sessionId}/>
      {commands && createPortal(<div className="glass-popover glass-surface glass-commands"
        ref={floatingRef} id="glass-commands" role="listbox" aria-label="/image" style={position??undefined}>
        <button role="option" id="glass-image" type="button" aria-selected="true" tabIndex={-1}
          className="glass-option" onMouseDown={e=>e.preventDefault()} onClick={pickCommand}>
          <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.4">
            <rect x="2" y="3" width="16" height="14" rx="3"/><circle cx="7" cy="8" r="1.4"/>
            <path d="m3 15 4-4 2 2 4-4 5 5"/>
          </svg>
          <strong>/image</strong><ImageCommandPill/>
        </button>
      </div>,document.body)}
      <DraftAttachments items={attachments} onRetry={retryFile} onRemove={removeFile} />
      {imageMode && <div className={styles.imageCommandRow}><ImageCommandPill /></div>}
      <div className={styles.textareaWrapper}>
        <textarea
          ref={textareaRef}
          className={clsx(styles.textarea, recording && isMobile && styles.textareaHidden)}
          placeholder={t('chatInputPlaceholderChat')}
          rows={2}
          aria-controls={commands ? 'glass-commands' : undefined}
          aria-activedescendant={commands ? 'glass-image' : undefined}
          aria-autocomplete="list"
          onCompositionStart={()=>setComposing(true)}
          onCompositionEnd={()=>setComposing(false)}
          // 移动端不自动聚焦，避免一打开就弹出键盘
          autoFocus={!isMobile}
          disabled={importingHistory}
          value={editorValue}
          onChange={(event) => setEditor(event.target.value)}
          onMouseDown={(event) => {
            // 首次点击时手动聚焦，避免 Safari 把整个页面滚到输入框位置。
            if (isMobile && event.button === 0 && document.activeElement !== event.currentTarget) {
              event.preventDefault()
              event.currentTarget.focus({ preventScroll: true })
            }
          }}
          onKeyDown={(event) => {
            if (commands && !event.nativeEvent.isComposing && !event.shiftKey) {
              if (event.key==='Escape') { event.preventDefault(); setSuggest(false); return }
              if (event.key==='Enter' || event.key==='Tab') { event.preventDefault(); pickCommand(); return }
            }
            if (event.key === 'Backspace' && imageMode && !editorValue && !event.nativeEvent.isComposing) {
              event.preventDefault()
              setText('')
              return
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files)
            if (files.length > 0) {
              event.preventDefault()
              acceptFiles(files)
            }
          }}
        />
        {recording && isMobile ? <Spectrum getAnalyser={voice.getAnalyser} /> : null}
        <div className={styles.mirror} aria-hidden>
          {`${editorValue}\n`}
        </div>
      </div>
      <div className={styles.functionRow} onPointerDownCapture={()=>setSuggest(false)} onFocusCapture={()=>setSuggest(false)}>
        <div className="glass-add" data-label={t('uploadFile')}>
          {attachmentSources ? <AttachmentSourceMenu disabled={importingHistory} busy={picking}
            choose={source=>{void chooseAttachment(source)}} /> : attachmentButton(openFiles)}
        </div>
        <ComposerChoice sessionId={sessionId} disabled={picking || importingHistory}/>
        <div className={styles.right} data-glass-actions>
          {sessionId===null&&<DraftModePicker disabled={importingHistory||picking}
            onChoose={keyboard=>{if(keyboard){textareaRef.current?.focus({preventScroll:true})}}}/>}
          <VoiceButton
            status={voice.status}
            disabled={!voice.available || importingHistory}
            seconds={voice.seconds}
            onClick={() => {
              if (voice.status !== 'idle') { void voice.toggle(); return }
              if (useChatStore.getState().importingHistory) return
              if (isNative ? !officialKeyReady : !ensureApiKey()) {
                if (isNative) openSettings('provider')
                return
              }
              void voice.toggle()
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept={attachmentAccept}
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {streaming && sessionId ? (
            <button
              type="button"
              className={styles.sendButton}
              aria-label={t('chatInputStopButtonTooltip')}
              onClick={() => {
                stopReadAloud()
                stopReply(sessionId)
              }}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label={t('send')}
              aria-disabled={!canSend}
              onClick={send}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20V4m-7 7 7-7 7 7" /></svg>
            </button>
          )}
        </div>
      </div>
      {dragging ? <DragMask /> : null}
    </div>
  )
}
