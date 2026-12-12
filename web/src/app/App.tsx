import {installChatSync} from '../services/chat/sync/runtime.js'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslate } from '../i18n/index.js'
import { useSettings } from '../services/settings.js'
import { useFullscreenDetails, useIsMobile, useMobileViewport, usePreventPageScroll } from './viewport.js'
import {
  bindChatPersistence,
  initChat,
  retrySaveSessions,
  selectSession,
  useChatStore,
} from '../services/chat/store.js'
import { SearchPanel } from '../components/search/SearchPanel.js'
import { closeSearchPanel, useSearchPanel } from '../components/search/searchPanelState.js'
import { selectCodePane, useCodePreview } from '../services/chat/codePreview.js'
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
import { ensureApiKey } from '../components/settings/settingsDialogState.js'
import { SettingsDialog } from '../components/settings/SettingsDialog.js'
import { Toast } from '../components/base/Toast.js'
import { showToast } from '../components/base/toastState.js'
import { onUploadNotice } from '../services/attachments.js'
import { Button } from '../components/base/Button.js'
import { CollapsedSider } from '../components/sider/CollapsedSider.js'
import { closeMobileSider, useMobileSider } from '../components/sider/mobileSiderState.js'
import { MobileSider, Sider } from '../components/sider/Sider.js'
import { usePaneLayout } from './usePaneLayout.js'
import { PaneDivider } from './PaneDivider.js'
import styles from './App.module.css'

export const App = () => {
  const t = useTranslate()
  const detailsLabels = useDetailsLabels()
  const isMobile = useIsMobile()
  const fullscreenDetails = useFullscreenDetails()
  const locale = useSettings((state) => state.locale)
  // 移动端侧边栏以独立抽屉管理开合状态
  const siderCollapsed = useSettings((state) => state.siderCollapsed) && !isMobile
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
  const frameRef = useMobileViewport(isMobile)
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
  const detailsOpen = useDetailsState(state => activeId !== null &&
    (fullscreenDetails ? state.narrow === activeId : state.wide.includes(activeId)))
  const leftDrawerOpen = useMobileSider(state => state.open)
  const preview = useCodePreview(state => state.preview)
  const showDetails = Boolean(session && detailsOpen && !searchEntry && !(isMobile && leftDrawerOpen))
  const wideLeft = !isMobile && !siderCollapsed
  useLayoutEffect(() => {
    // React 18 DOM typings do not include inert, but the platform property
    // also takes the underlying chat/left rail out of the accessibility tree.
    frameRef.current?.querySelectorAll<HTMLElement>(
      '[data-layout-pane="chat"], [data-layout-pane="left"]',
    ).forEach(node => { node.inert = showDetails && fullscreenDetails })
  }, [frameRef, showDetails, fullscreenDetails, wideLeft])
  const wideSearch = !isMobile && Boolean(searchEntry)
  const wideDetails = !fullscreenDetails && showDetails
  const panes = usePaneLayout(frameRef, {left: wideLeft, right: wideDetails || wideSearch})
  const previousLayout = useRef({ id:activeId, fullscreen:fullscreenDetails })

  useLayoutEffect(() => {
    const previous = previousLayout.current
    previousLayout.current = { id:activeId, fullscreen:fullscreenDetails }
    if (previous.id !== activeId) {
      if (useDetailsState.getState().narrow !== activeId) resetMobileDetails()
      return
    }
    if (!activeId || previous.fullscreen === fullscreenDetails) return
    const state = useDetailsState.getState()
    if (fullscreenDetails) {
      // Split-to-portrait starts closed. It never clears the selected preview.
      resetMobileDetails()
      setDetailsOpen(activeId, false, false)
    } else {
      setDetailsOpen(activeId, false, state.narrow === activeId)
      resetMobileDetails()
    }
  }, [activeId, fullscreenDetails])

  const treeButtonRef = useRef<HTMLButtonElement>(null)
  const keyboardTreeTrigger = useRef(false)
  const closeDetails = useCallback(() => {
    if (!activeId) return
    const focusWasInDetails = document.getElementById(DETAILS_PANEL_ID)?.contains(document.activeElement)
    setDetailsOpen(activeId, fullscreenDetails, false)
    if (fullscreenDetails || focusWasInDetails) requestAnimationFrame(() => {
      if (keyboardTreeTrigger.current) {
        const trigger = isAndroid ? document.getElementById(ANDROID_BRANCH_BUTTON_ID) : treeButtonRef.current
        trigger?.focus({preventScroll:true})
      }
      else frameRef.current?.querySelector<HTMLElement>('[data-layout-pane="chat"]')?.focus({preventScroll:true})
      keyboardTreeTrigger.current = false
    })
  }, [activeId, fullscreenDetails, frameRef])
  const openDetails = useCallback(() => {
    const id = useChatStore.getState().activeId
    if (!id) return
    closeSearchPanel()
    closeMobileSider()
    if (!fullscreenDetails) resetMobileDetails()
    setDetailsOpen(id, fullscreenDetails, true)
  }, [fullscreenDetails])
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
  useRightEdgeSwipe(frameRef, session?.id, !isAndroid && !detailsOpen && !searchEntry && !leftDrawerOpen, openTreeFromEdge)
  const consumedPreview = useRef(0)
  useLayoutEffect(() => {
    const apply = (signal: number) => {
      if (signal === consumedPreview.current || !useChatStore.getState().activeId) return
      consumedPreview.current = signal
      openDetails()
    }
    const unsubscribe = useCodePreview.subscribe(next => apply(next.openSignal))
    apply(useCodePreview.getState().openSignal)
    return unsubscribe
  }, [openDetails, activeId])

  const divider = (side: 'left' | 'right') => panes.actual.total > 0
    ? <PaneDivider side={side} label={t(side === 'left' ? 'resizeLeftPane' : 'resizeRightPane')}
        metrics={panes.actual} onResize={panes.apply} onCommit={panes.commit} /> : null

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
  useEffect(closeMobileSider, [activeId, isMobile])

  useEffect(() => {
    installChatSync()
    void initChat()
    // 首次打开先在设置里输入 API Key
    if (!isNative) ensureApiKey()
  }, [])

  return (
    <>
      <div ref={frameRef} data-pane-frame className={styles.frame + (isMobile ? ' ' + styles.mobileFrame : '')}>
        {isMobile ? <MobileSider /> : wideLeft ? (
          <div className={styles.leftPane} data-layout-pane="left"
            style={panes.actual.total ? {width:panes.actual.left} : undefined}>
            <Sider />
            {divider('left')}
          </div>
        ) : null}
        <main className={styles.main} data-layout-pane="chat" tabIndex={-1}>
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
            {siderCollapsed ? <CollapsedSider /> : null}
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
                siderCollapsed={siderCollapsed}
                onViewTree={openTreeFromButton}
              />
            ) : (
              <Welcome />
            )}
          </div>
        </main>
        {searchEntry && !(isMobile && leftDrawerOpen) && (wideSearch ? (
          <div className={styles.rightPane} data-layout-pane="right"
            style={panes.actual.total ? {width:panes.actual.right} : undefined}>
            <SearchPanel narrow={false} />
            {divider('right')}
          </div>
        ) : <SearchPanel narrow />)}
        {(showDetails || preview) && session ? (
          <div className={fullscreenDetails ? styles.fullscreenRight : styles.rightPane}
            data-layout-pane={showDetails && !fullscreenDetails ? 'right' : undefined}
            data-details-placement={fullscreenDetails ? 'fullscreen' : 'split'}
            hidden={!showDetails}
            style={!fullscreenDetails && panes.actual.total ? {width:panes.actual.right} : undefined}>
            <ConversationDetails session={session} narrow={fullscreenDetails} open={showDetails} onClose={closeDetails} />
            {wideDetails && divider('right')}
          </div>
        ) : null}
      </div>
      <SettingsDialog />
      <SessionDeletionDialog />
      <AppUpdatePrompt ready={ready && androidChatSettled} />
      <Toast />
    </>
  )
}
