import {installChatSync} from '../services/chat/sync/runtime.js'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslate } from '../i18n/index.js'
import { useSettings } from '../services/settings.js'
import { isTabletDevice, useIsMobile, useMobileViewport, usePreventPageScroll } from './viewport.js'
import {
  bindChatPersistence,
  initChat,
  retrySaveSessions,
  selectSession,
  useChatStore,
} from '../services/chat/store.js'
import { SearchPanel } from '../components/search/SearchPanel.js'
import { closeSearchPanel, useSearchPanel } from '../components/search/searchPanelState.js'
import { getVisibleMessages } from '../services/chat/branches.js'
import { visibleRenders } from '../services/chat/renderArtifacts.js'
import { reconcilePages, showBrowser, selectCodePane, useCodePreview } from '../services/chat/codePreview.js'
import { ConversationDetails, DETAILS_PANEL_ID } from '../components/details/ConversationDetails.js'
import { useDetailsLabels } from '../components/details/detailsLabels.js'
import { useRightEdgeSwipe } from '../components/details/useRightEdgeSwipe.js'
import { resetMobileDetails, setDetailsOpen, useDetailsState } from '../components/details/detailsState.js'
import { ANDROID_BRANCH_BUTTON_ID } from '../components/session/CreateBranchButton.js'
import { SessionView } from '../components/session/SessionView.js'
import { SessionDeletionDialog } from '../components/session/SessionDeletionDialog.js'
import { MobileHeader } from '../components/session/MobileHeader.js'
import { Welcome } from '../components/session/Welcome.js'
import { AppUpdatePrompt } from '../components/update/AppUpdatePrompt.js'
import { startAppUpdateWatch } from '../services/appUpdateWatch.js'
import { isAndroid, isNative } from '../services/api/nativeBridge.js'
import { ensureApiKey, useSettingsDialog, openSettings, closeSettings } from '../components/settings/settingsDialogState.js'
import { SettingsDialog } from '../components/settings/SettingsDialog.js'
import { Toast } from '../components/base/Toast.js'
import { showToast } from '../components/base/toastState.js'
import { onUploadNotice } from '../services/attachments.js'
import { Button } from '../components/base/Button.js'
import { GlassDock, type Page } from './GlassDock.js'
import './glass.css'
import { closeMobileSider, openMobileSider, useMobileSider } from '../components/sider/mobileSiderState.js'
import { Sider } from '../components/sider/Sider.js'
import { useEdgeSwipe } from '../components/sider/useEdgeSwipe.js'
import styles from './App.module.css'

export const App = () => {
  const t = useTranslate()
  const detailsLabels = useDetailsLabels()
  const isMobile = useIsMobile()
  const settingsOpen = useSettingsDialog(state => state.open)
  const [emptyTree, setEmptyTree] = useState(false)
  const locale = useSettings((state) => state.locale)
  const ready = useChatStore((state) => state.ready)
  const initError = useChatStore((state) => state.initError)
  const saveError = useChatStore((state) => Object.values(state.sessionSaveErrors).some(Boolean))
  const importingHistory = useChatStore((state) => state.importingHistory)
  const session = useChatStore((state) =>
    state.activeId !== null && Object.hasOwn(state.sessionCache, state.activeId)
      ? state.sessionCache[state.activeId]
      : undefined
  )
  const sessionLoadError = useChatStore((state) =>
    state.activeId === null ? false : state.sessionLoadErrors[state.activeId] === true
  )
  const frameRef = useMobileViewport(true)
  const streaming = useChatStore((state) =>
    state.activeId === null ? false : Object.hasOwn(state.streaming, state.activeId)
  )
  const activeId = useChatStore((state) => state.activeId)
  const androidChatSettled = ready
    ? activeId === null || Boolean(session) || sessionLoadError
    : Boolean(initError)
  useLayoutEffect(() => {
    const bridge = window as Window & { seekDeckAndroid?: boolean; seekDeckAndroidChatReady?: boolean }
    if (!bridge.seekDeckAndroid) return
    // A usable chat or a visible recovery action is ready; the loading shell alone is not.
    bridge.seekDeckAndroidChatReady = androidChatSettled
    return () => { bridge.seekDeckAndroidChatReady = false }
  }, [androidChatSettled])
  const searchEntry = useSearchPanel((state) => state.entry)
  const detailsOpen = useDetailsState(state => activeId !== null && state.narrow === activeId)
  const leftDrawerOpen = useMobileSider(state => state.open)
  const preview = useCodePreview(state => state.preview)
  const previewSelected = useCodePreview(state => state.active === 'preview')
  useLayoutEffect(()=>{
    const state=useCodePreview.getState()
    if(!state.tabs.length&&state.sessionId===(session?.id??null)&&state.agentMode===(session?.agentMode===true))return
    const messages=session?getVisibleMessages(session):[]
    reconcilePages(session?.id??null,session?.agentMode===true,visibleRenders(messages),
      messages.some(m=>m.role==='assistant'&&(m.status==='streaming'||m.status==='pending')))
  },[session])
  const [expandedArtifact, setExpandedArtifact] = useState<string | null>(null)
  const tabletHistoryOpen = isTabletDevice && leftDrawerOpen
  const pagesRef = useRef<HTMLDivElement>(null)
  const historyRef = useRef<HTMLElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const browserPage=useCodePreview(s=>s.agentMode&&s.browserOpen&&s.sessionId===activeId)
  const page:Page = settingsOpen ? 'settings' : leftDrawerOpen && !isTabletDevice ? 'history' :
    browserPage ? 'browser' : searchEntry || (session && detailsOpen) || (!activeId && emptyTree) ? 'tree' : 'chat'
  const showDetails = page==='browser'||page==='tree' && !searchEntry && detailsOpen
  const expanded = Boolean(showDetails && previewSelected && preview && expandedArtifact===preview.id)
  useLayoutEffect(() => {
    if (!expanded && expandedArtifact) setExpandedArtifact(null)
  }, [expanded,expandedArtifact])
  const exitPreview = useCallback(() => {
    setExpandedArtifact(null)
    requestAnimationFrame(() => (document.querySelector<HTMLButtonElement>('[data-browser-back]')??document.querySelector<HTMLButtonElement>('[data-preview-expand]'))?.focus({preventScroll:true}))
  }, [])
  useEdgeSwipe()
  useLayoutEffect(() => {
    // Keep the composer (draft, attachments, stream and scroll) mounted, not interactive.
    const chat = frameRef.current?.querySelector<HTMLElement>('[data-layout-pane="chat"]')
    if (chat) chat.inert = page !== 'chat'
  }, [page,frameRef])
  useLayoutEffect(() => {
    setEmptyTree(false)
    if (useDetailsState.getState().narrow !== activeId) resetMobileDetails()
  }, [activeId])

  const treeButtonRef = useRef<HTMLButtonElement>(null)
  const keyboardTreeTrigger = useRef(false)
  const closeDetails = useCallback(() => {
    if (!activeId) { setEmptyTree(false); return }
    showBrowser(false)
    const focusWasInDetails = document.getElementById(DETAILS_PANEL_ID)?.contains(document.activeElement)
    resetMobileDetails()
    if (focusWasInDetails || keyboardTreeTrigger.current) requestAnimationFrame(() => {
      if (keyboardTreeTrigger.current) {
        const trigger = isAndroid ? document.getElementById(ANDROID_BRANCH_BUTTON_ID) : treeButtonRef.current
        trigger?.focus({preventScroll:true})
      }
      else frameRef.current?.querySelector<HTMLElement>('[data-layout-pane="chat"]')?.focus({preventScroll:true})
      keyboardTreeTrigger.current = false
    })
  }, [activeId, frameRef])
  const openDetails = useCallback(() => {
    const id = useChatStore.getState().activeId
    if (!id) { setEmptyTree(true); return }
    closeSearchPanel()
    closeMobileSider()
    setDetailsOpen(id, true, true)
  }, [])
  const openTree = useCallback(() => {
    selectCodePane('tree')
    openDetails()
  }, [openDetails])
  const openTreeFromEdge = useCallback(() => {
    keyboardTreeTrigger.current = false
    openTree()
  }, [openTree])
  const openTreeFromButton = useCallback(() => {
    keyboardTreeTrigger.current = true
    openTree()
  }, [openTree])
  useRightEdgeSwipe(frameRef, session?.id, !isAndroid && page==='chat', openTreeFromEdge)
  const consumedPreview = useRef(0)
  useLayoutEffect(() => {
    const apply = (signal: number) => {
      if (signal === consumedPreview.current || !useChatStore.getState().activeId) return
      consumedPreview.current = signal
      // A streaming reply can finish rendering in a hidden chat. Keep the
      // artifact ready in its tab, but do not steal focus from another page.
      if (!useMobileSider.getState().open && !useSettingsDialog.getState().open) {
        if(useCodePreview.getState().agentMode)showBrowser(true)
        else openDetails()
      }
    }
    const unsubscribe = useCodePreview.subscribe(next => apply(next.openSignal))
    apply(useCodePreview.getState().openSignal)
    return unsubscribe
  }, [openDetails, activeId])

  const go = useCallback((next:Page) => {
    if (isTabletDevice && next==='history') {
      if (useMobileSider.getState().open) closeMobileSider()
      else openMobileSider()
      return
    }
    if (next===page) { if (isTabletDevice) closeMobileSider(); return }
    if (settingsOpen) closeSettings()
    showBrowser(next==='browser')
    closeSearchPanel()
    closeMobileSider()
    resetMobileDetails()
    setEmptyTree(false)
    if (next==='history') openMobileSider()
    if (next==='settings') openSettings()
    if (next==='tree') openTree()
  }, [page,settingsOpen,openTree])

  const showSelectedChat = useCallback(() => {
    go('chat')
  }, [go])

  useLayoutEffect(() => {
    const panes = pagesRef.current
    if (!panes) return
    if (tabletHistoryOpen) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      historyRef.current?.focus({preventScroll:true})
      panes.inert = true
    } else {
      panes.inert = false
      const previous = returnFocusRef.current
      returnFocusRef.current = null
      if (previous && document.activeElement === document.body) {
        if (previous.isConnected && previous.getClientRects().length &&
            !previous.closest('[hidden],[aria-hidden=true],[inert]')) previous.focus({preventScroll:true})
        else frameRef.current?.querySelector<HTMLButtonElement>('[data-glass-tab=history]')?.focus({preventScroll:true})
      }
    }
  }, [tabletHistoryOpen, frameRef])

  useEffect(() => {
    if (!tabletHistoryOpen) return
    const dismiss = (event:Event) => {
      if (event.defaultPrevented || (event instanceof KeyboardEvent && event.key!=='Escape') ||
          document.querySelector('dialog[open],[aria-modal=true],[role=menu],[role=listbox]')) return
      event.preventDefault()
      closeMobileSider()
    }
    document.addEventListener('keydown',dismiss,true)
    document.addEventListener('seekdeck:android-back',dismiss,true)
    return () => {
      document.removeEventListener('keydown',dismiss,true)
      document.removeEventListener('seekdeck:android-back',dismiss,true)
    }
  }, [tabletHistoryOpen])

  useEffect(() => {
    if (page!=='history' && page!=='tree' && page!=='browser') return
    const back=(event:Event) => {
      if (event.defaultPrevented || (event instanceof KeyboardEvent && event.key!=='Escape') ||
          document.querySelector('dialog[open], [aria-modal="true"], [role="menu"]')) return
      if (showDetails && event instanceof KeyboardEvent) return // Owned by ConversationDetails.
      event.preventDefault()
      if (expanded) exitPreview()
      else go('chat')
    }
    document.addEventListener('seekdeck:android-back',back)
    document.addEventListener('keydown',back)
    return () => {
      document.removeEventListener('seekdeck:android-back',back)
      document.removeEventListener('keydown',back)
    }
  }, [page,go,showDetails,expanded,exitPreview])

  useLayoutEffect(() => {
    if (page !== 'chat' || tabletHistoryOpen) document.dispatchEvent(new Event('seekdeck:leave-chat'))
  }, [page, tabletHistoryOpen])
  usePreventPageScroll(isMobile)

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // 文件数、存储空间达到上限时，附件上只显示「上传失败」，原因用 toast 说明
  useEffect(() => onUploadNotice(showToast), [])
  useEffect(bindChatPersistence, [])
  useEffect(startAppUpdateWatch, [])

  // 搜索结果面板只属于当前会话
  useEffect(closeSearchPanel, [activeId])
  // 移动端选中会话、切换布局后收起抽屉
  useEffect(closeMobileSider, [activeId])

  useEffect(() => {
    installChatSync()
    void initChat()
    // 首次打开先在设置里输入 API Key
    if (!isNative) ensureApiKey()
  }, [])

  return (
    <>
      <div ref={frameRef} data-pane-frame className={styles.frame+' '+styles.mobileFrame+' glass-app'} data-page={page}
        data-tablet-history-open={tabletHistoryOpen || undefined}>
        <div className="glass-stage">
        <div ref={pagesRef} className="glass-panes">
        {page==='history' && <div data-layout-pane="left" data-mobile-drawer="left" className="glass-page"><Sider mobile /></div>}
        <main className={styles.main+' glass-page'} data-layout-pane="chat" tabIndex={-1} aria-hidden={page!=='chat'}>
          {session && !isAndroid ? <button ref={treeButtonRef} type="button" id="open-conversation-tree"
            className={styles.treeKeyboardShortcut} aria-controls={showDetails ? DETAILS_PANEL_ID : undefined}
            aria-expanded={showDetails} title={detailsLabels.title}
            onClick={() => {
              if (showDetails) { closeDetails(); return }
              openTreeFromButton()
            }}><span>{detailsLabels.title}</span></button> : null}
          {saveError ? (
            <div className={styles.saveError} role="alert">
              <span>{t('sessionSaveFailed')}</span>
              <Button
                variant="outlined"
                size="s"
                disabled={importingHistory}
                onClick={retrySaveSessions}
              >
                {t('retry')}
              </Button>
            </div>
          ) : null}
          <div className={styles.content}>
            {!ready || (activeId !== null && !session) ? (
              <div className={styles.loadingView}>
                {isMobile ? <MobileHeader /> : null}
                <div className={styles.loadingState} role="status" aria-live="polite">
                  <span>
                    {(!ready ? initError : sessionLoadError)
                      ? t(!ready ? 'sessionListLoadFailed' : 'sessionLoadFailed')
                      : t('sessionLoading')}
                  </span>
                  {(!ready ? initError : sessionLoadError) ? (
                    <Button
                      variant="outlined"
                      size="m"
                      onClick={() => {
                        if (!ready) {
                          void initChat()
                        } else if (activeId !== null) {
                          selectSession(activeId)
                        }
                      }}
                    >
                      {t('retry')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : session ? (
              <SessionView
                session={session}
                streaming={streaming}
                siderCollapsed={false}
                onViewTree={openTreeFromButton}
              />
            ) : (
              <Welcome />
            )}
          </div>
        </main>
        {page==='tree' && searchEntry && <div className="glass-page glass-search"><SearchPanel /></div>}
        {(showDetails || preview) && session && <div className="glass-page" data-layout-pane="right"
            data-details-placement="fullscreen" hidden={!showDetails}>
          <ConversationDetails session={session} narrow open={showDetails}
            expanded={expanded} onExpand={() => setExpandedArtifact(preview?.id ?? null)}
            onClose={expanded ? exitPreview : closeDetails} />
        </div>}
        {page==='tree' && !session && !searchEntry && <div className="glass-empty glass-page">
          <h2>{detailsLabels.title}</h2>
          <Button variant="outlined" size="m" onClick={()=>go('chat')}>{t('newChat')}</Button>
        </div>}
        <SettingsDialog />
        </div>
        {tabletHistoryOpen && <div className="glass-tablet-history" data-tablet-history>
          <div className="glass-history-scrim" data-history-scrim onClick={closeMobileSider} aria-hidden="true" />
          <aside ref={historyRef} id="tablet-history-panel" className="glass-history-panel glass-surface"
            data-layout-pane="left" data-mobile-drawer="left" tabIndex={-1}
            aria-label={locale==='en-US'?'Conversation history':locale==='zh-TW'?'對話歷史':'对话历史'}>
            <Sider mobile glass onOpenChat={showSelectedChat} />
          </aside>
        </div>}
        </div>
        {(!expanded || page==='browser') && <GlassDock page={page} go={go} historyExpanded={isTabletDevice ? tabletHistoryOpen : undefined} />}
      </div>
      <SessionDeletionDialog />
      <AppUpdatePrompt ready={ready && androidChatSettled} />
      <Toast />
    </>
  )
}
