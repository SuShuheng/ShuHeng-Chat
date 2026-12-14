import clsx from 'clsx'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createSessionBranch, loadSessionFamily, selectSession, selectSessionMessage, useChatStore } from '../../services/chat/store.js'
import type { Session } from '../../services/chat/types.js'
import { closeCodePreview, selectCodePane, useCodePreview } from '../../services/chat/codePreview.js'
import { CodePreviewContent } from '../code/CodePreviewContent.js'
import { requestSessionDeletion } from '../session/SessionDeletionDialog.js'
import { useDetailsLabels } from './detailsLabels.js'
import { buildConversationGraph, type GraphNode } from './conversationGraph.js'
import { jumpToBranchMessage, setDetailsOpen } from './detailsState.js'
import { GraphViewport } from './GraphViewport.js'
import styles from './ConversationDetails.module.css'

export const DETAILS_PANEL_ID = 'conversation-details'

export const ConversationDetails = ({
  session, narrow, open, onClose, expanded, onExpand,
}: { session: Session; narrow: boolean; open: boolean; onClose: () => void; expanded:boolean; onExpand:()=>void }) => {
  const labels = useDetailsLabels()
  const preview = useCodePreview(state => state.preview)
  const active = useCodePreview(state => state.active)
  const browser = useCodePreview(s=>s.agentMode && s.browserOpen)
  const standalone = session.agentMode===true
  const showPreview = standalone?browser:Boolean(preview && active === 'preview')
  const graphOpen = open && !showPreview
  const panelRef = useRef<HTMLElement>(null)
  const summaries = useChatStore(state => state.sessions)
  const [family, setFamily] = useState<{ sessionId: string; sessions: Session[]; error: boolean }>()
  const [renderError, setRenderError] = useState(false)
  const [actionError, setActionError] = useState<'jumpError' | 'branchError'>()
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!graphOpen) return
    let live = true
    void loadSessionFamily(session.id).then(sessions => {
      if (live) setFamily({ sessionId: session.id, sessions, error: false })
    }).catch(() => {
      if (live) setFamily({ sessionId: session.id, sessions: [], error: true })
    })
    return () => { live = false }
  }, [session.id, summaries, graphOpen])
  const inFamily = family?.sessionId === session.id ? family : undefined
  const graph = useMemo(() => {
    if (!graphOpen) return undefined
    const siblings = inFamily?.sessions ?? []
    return buildConversationGraph(
      siblings.some(item => item.id === session.id)
        ? siblings.map(item => item.id === session.id ? session : item)
        : [...siblings, session], session.id
    )
  }, [inFamily, session, graphOpen])
  const jump = async (node: GraphNode) => {
    if (pending) return
    setPending(true)
    setActionError(undefined)
    try {
      if (node.message) {
        if (!await selectSessionMessage(node.owner.id, node.message.id)) {
          setActionError('jumpError')
          return
        }
        jumpToBranchMessage(node.owner.id, node.message.id)
      } else {
        selectSession(node.owner.id)
      }
      if (narrow) onClose()
      else if (node.owner.id !== session.id) setDetailsOpen(node.owner.id, false, true)
    } catch {
      setActionError('jumpError')
    } finally {
      setPending(false)
    }
  }
  const branch = async (node: GraphNode) => {
    if (pending) return
    setPending(true)
    setActionError(undefined)
    try {
      const id = await createSessionBranch(node.owner.id, node.message?.role === 'assistant' &&
        (node.message.status === 'pending' || node.message.status === 'streaming') ? node.prompt?.id : node.message?.id)
      if (!id) { setActionError('branchError'); return }
      if (narrow) onClose()
      else setDetailsOpen(id, false, true)
    } catch {
      setActionError('branchError')
    } finally {
      setPending(false)
    }
  }

  useEffect(() => {
    if (!open) return
    if (expanded&&!browser) panelRef.current?.querySelector<HTMLButtonElement>('[data-right-pane-grip]')?.focus({preventScroll:true})
    else if (narrow&&!browser) panelRef.current?.focus({ preventScroll: true })
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not(#' + DETAILS_PANEL_ID + ')')) return
      if (event.key === 'Escape') { onClose(); return }
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  }, [narrow, onClose, open, expanded, browser])

  return <aside ref={panelRef} id={DETAILS_PANEL_ID}
      className={clsx(styles.panel, narrow && styles.fullscreen)}
      data-expanded-preview={expanded&&!browser || undefined}
      data-fullscreen-details={narrow ? 'true' : undefined}
      aria-label={labels.title} tabIndex={-1}
      role="region">
    <header className={styles.tabsHeader} hidden={expanded||browser}>
      <div className={styles.tabs} role="tablist" aria-label={labels.tabs}
        onKeyDown={event => {
          if (standalone || !preview || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
          event.preventDefault()
          const next = event.key === 'Home' ? 'tree' : event.key === 'End' ? 'preview' : showPreview ? 'tree' : 'preview'
          selectCodePane(next)
          document.getElementById('right-tab-' + next)?.focus()
        }}>
        <button type="button" role="tab" id="right-tab-tree" aria-selected={!showPreview}
          aria-controls="right-content-tree" tabIndex={showPreview ? -1 : 0} onClick={() => selectCodePane('tree')}>
          {labels.treeTab}
        </button>
        {preview && !standalone ? <button type="button" role="tab" id="right-tab-preview" aria-selected={showPreview}
          aria-controls="right-content-preview" tabIndex={showPreview ? 0 : -1} onClick={() => selectCodePane('preview')}>
          {labels.previewTab}
        </button> : null}
      </div>
      {preview && !standalone ? <button type="button" className={styles.closeTab} data-code-preview-close
        aria-label={labels.closePreview} title={labels.closePreview} onClick={() => {
          closeCodePreview()
          document.getElementById('right-tab-tree')?.focus()
        }}><XIcon /></button> : null}
      <button type="button" className={styles.closePane} aria-label={labels.closePane} title={labels.closePane}
        onClick={onClose}><XIcon /></button>
    </header>
    <div id="right-content-tree" className={styles.tabContent} role="tabpanel" aria-labelledby="right-tab-tree" hidden={showPreview}>
      {inFamily && graph && graph.drawNodes.length > 0 && (
        <GraphViewport code={graph.code} nodes={graph.drawNodes} sessionId={session.id} pending={pending}
          labels={labels} onView={node => void jump(node)} onBranch={node => void branch(node)}
          onDelete={node => requestSessionDeletion([node.owner.id])} onRenderError={setRenderError} />
      )}
      {graph && (renderError || (inFamily?.error && !graph.drawNodes.length)) &&
        <p className={styles.status} role="status">{labels.graphError}</p>}
      {graph && actionError && <p className={styles.status} role="status">{labels[actionError]}</p>}
    </div>
    {preview ? <div id="right-content-preview" className={styles.tabContent} role={standalone?"region":"tabpanel"}
      aria-labelledby={standalone?undefined:"right-tab-preview"} hidden={!showPreview}>
      <CodePreviewContent visible={open && showPreview} expanded={expanded} onExpand={onExpand} onExitFullscreen={onClose} expandLabel={labels.expandPreview} />
    </div> : null}
    {showPreview && narrow && open && !browser ? <PaneGrip key={expanded?'full':'pane'} panelRef={panelRef}
      label={expanded ? labels.exitPreview : labels.backToChat} onClose={onClose} /> : null}
  </aside>
}

const XIcon = () => <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
  <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
</svg>

/** Only this narrow, dedicated edge control owns the swipe. Preview and graph keep their own gestures. */
const PaneGrip = ({panelRef,onClose,label}: {panelRef:RefObject<HTMLElement>;onClose: () => void;label:string}) => {
  const ref=useRef<HTMLButtonElement>(null)
  const swiped=useRef(false)
  const drag = useRef<{id:number;x:number;y:number}|null>(null)
  const nativeDragging=useRef(false)
  const closeTimer = useRef<number>()
  const reset = useCallback(() => {
    const panel = panelRef.current
    if (!panel) return
    delete panel.dataset.detailsDragging
    panel.style.removeProperty('--details-slide-x')
  },[panelRef])
  const begin=useCallback(()=>{
    if(closeTimer.current!==undefined)return false
    if(panelRef.current)panelRef.current.dataset.detailsDragging='true'
    return true
  },[panelRef])
  const move=useCallback((x:number,y:number)=>{
    if(panelRef.current?.dataset.expandedPreview)return
    const dx=Math.max(0,x)
    if(dx<=Math.abs(y)*1.12)panelRef.current?.style.removeProperty('--details-slide-x')
    else panelRef.current?.style.setProperty('--details-slide-x',dx+'px')
  },[panelRef])
  const finish=useCallback((x:number,y:number)=>{
    if(x<=48||x<=Math.abs(y)*1.55){reset();return}
    const panel=panelRef.current
    if(!panel||panel.dataset.expandedPreview||matchMedia('(prefers-reduced-motion: reduce)').matches){onClose();return}
    delete panel.dataset.detailsDragging
    panel.style.setProperty('--details-slide-x',panel.offsetWidth+'px')
    closeTimer.current=window.setTimeout(()=>{closeTimer.current=undefined;onClose()},195)
  },[onClose,panelRef,reset])
  useEffect(()=>{
    const anchor=ref.current
    const receive=(event:Event)=>{
      const {phase,x,y}=(event as CustomEvent<{phase:string;x:number;y:number}>).detail??{}
      if(phase==='begin') {nativeDragging.current=begin();return}
      if(!nativeDragging.current)return
      if(phase==='move'&&Number.isFinite(x)&&Number.isFinite(y)){move(x,y);return}
      nativeDragging.current=false
      if(phase==='end'&&Number.isFinite(x)&&Number.isFinite(y))finish(x,y)
      else reset()
    }
    anchor?.addEventListener('shuheng-preview-grip',receive)
    return ()=>anchor?.removeEventListener('shuheng-preview-grip',receive)
  },[begin,move,finish,reset])
  useEffect(()=>()=>{window.clearTimeout(closeTimer.current);reset()},[reset])
  return <button ref={ref} type="button" className={styles.grip} aria-label={label} title={label} data-right-pane-grip
    onClick={event=>{if(!swiped.current||event.detail===0)onClose()}}
    onPointerDown={event=>{
      if(event.button!==0||!event.isPrimary||!begin())return
      swiped.current=false
      drag.current={id:event.pointerId,x:event.clientX,y:event.clientY}
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event=>{
      const start=drag.current
      if(start?.id===event.pointerId)move(event.clientX-start.x,event.clientY-start.y)
    }}
    onPointerUp={event=>{
      const start=drag.current
      if(start?.id!==event.pointerId)return
      drag.current=null
      swiped.current=Math.hypot(event.clientX-start.x,event.clientY-start.y)>8
      finish(event.clientX-start.x,event.clientY-start.y)
    }}
    onPointerCancel={()=>{if(drag.current){drag.current=null;reset()}}}
    onLostPointerCapture={()=>{if(drag.current){drag.current=null;reset()}}}><span /></button>
}
