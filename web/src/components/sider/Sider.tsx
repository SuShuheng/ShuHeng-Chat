import {SidebarChatSync} from '../settings/ChatSyncSettings.js'
import clsx from 'clsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16, IconDownloadOutline16, IconPanelLeftOutline16, IconTrashOutline16, NewChatIcon } from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { ModeGlyph } from '../base/ModeGlyph.js'
import { useAgentPreferences, type ConversationMode } from '../../services/chat/agentPreferences.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import { newChat, useChatStore } from '../../services/chat/store.js'
import { saveHistoryZip } from '../../services/chat/saveHistoryZip.js'
import { showToast } from '../base/toastState.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { requestSessionDeletion, useSessionDeletion } from '../session/SessionDeletionDialog.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import { prunePinnedSessions, setPinnedSessions, usePinnedSessions } from './pinnedSessions.js'
import { PinIcon, SelectConversationsIcon, useSiderLabels } from './siderLabels.js'
import { useTwoFingerSelect } from './useTwoFingerSelect.js'
import { expandBranches, pruneBranches, toggleBranch, useBranchExpansion } from './branchExpansion.js'
import { buildSessionTree, flattenSessionTree } from './sessionTree.js'
import { useEdgeSwipe } from './useEdgeSwipe.js'
import styles from './Sider.module.css'

const modes = ['agent', 'simple'] as const
const preferenceKey = 'chat-demo:history-folded-modes'
function readFoldedModes(): Record<ConversationMode, boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null')
    return {agent: saved?.agent === true, simple: saved?.simple === true}
  } catch { return {agent: false, simple: false} }
}

let lastRevealedActive: string | null | undefined

/** 展开的侧边栏：名称与收起按钮、开启新对话、按时间分组的会话列表、底部设置；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = ({ mobile = false, glass = false, onOpenChat }: { mobile?: boolean; glass?: boolean; onOpenChat?: () => void }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [now, setNow] = useState(Date.now)
  const labels = useSiderLabels()
  const pinIds = usePinnedSessions((state) => state.ids)
  const ready = useChatStore((state) => state.ready)
  const importing = useChatStore((state) => state.importingHistory)
  const byId = useMemo(() => new Map(sessions.map(session => [session.id, session])), [sessions])
  const tree = useMemo(() => buildSessionTree(sessions, pinIds), [sessions, pinIds])
  const collapsed = useBranchExpansion(state => state.collapsed)
  const pins = useMemo(() => pinIds.flatMap(id => tree.parent.has(id) ? [] : byId.get(id) ?? []), [byId, pinIds, tree])
  const pinned = useMemo(() => new Set(pinIds), [pinIds])
  const modeId = useId()
  const allowAgent = useAgentPreferences(state => state.enabled)
  const [folded, setFolded] = useState(readFoldedModes)
  const toggleMode = (mode: ConversationMode) => {
    const next = {...folded, [mode]: !folded[mode]}
    setFolded(next)
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)) } catch { /* Keep session preference. */ }
  }
  const sections = useMemo(() => {
    const groups = [
      ...(pins.length ? [{ key: 'pinned', label: labels.pinned, sessions: pins }] : []),
      {key:'sync-recovered',label:t('davRecovered'),sessions:tree.roots.filter(s=>s.syncRecovered&&!pinned.has(s.id))},
      ...groupSessions(tree.roots.filter(session => !pinned.has(session.id)&&!session.syncRecovered), now, t),
    ]
    return modes.map(mode => {
      const agent = mode === 'agent'
      const count = sessions.filter(row => (row.agentMode === true) === agent).length
      return {mode, count, groups: folded[mode] ? [] : groups.flatMap(group => {
        const roots = group.sessions.filter(row => (row.agentMode === true) === agent)
        return roots.length ? [{key: group.key, label: group.label, rows: flattenSessionTree(roots, tree.children, collapsed)}] : []
      })}
    })
  }, [collapsed, folded, labels, now, pinned, pins, sessions, tree, t])
  // Opening a child from an entry other than this list reveals its parents.
  // An explicit collapse isn't overwritten just for changing a title or pin.
  const parentRef = useRef(tree.parent)
  parentRef.current = tree.parent
  useEffect(() => {
    if (lastRevealedActive === activeId) return
    lastRevealedActive = activeId
    const ancestors = new Set<string>()
    let parent = activeId === null ? undefined : parentRef.current.get(activeId)
    while (parent && !ancestors.has(parent)) {
      ancestors.add(parent)
      parent = parentRef.current.get(parent)
    }
    expandBranches(ancestors)
  }, [activeId])
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const deleting = useSessionDeletion(state => state.request !== null)
  const [exporting, setExporting] = useState(false)
  const exportLock = useRef(false)
  const exportSelected = async (ids: readonly string[]) => {
    if (!ids.length || importing || deleting || exportLock.current) return
    exportLock.current=true
    setExporting(true)
    try { await saveHistoryZip(ids) }
    catch { showToast(t('historyExportFailed')) }
    finally { exportLock.current=false; setExporting(false) }
  }
  const selected = selection ? [...selection].filter(id => byId.has(id)) : []
  const unpin = selected.length > 0 && selected.every(id => pinned.has(id))
  const list = useRef<HTMLDivElement>(null)
  useTwoFingerSelect(list, selection, setSelection, !deleting && !importing)
  useEffect(() => {
    if (ready && !importing) {
      const valid = new Set(byId.keys())
      prunePinnedSessions(valid)
      pruneBranches(valid)
    }
    setSelection(previous => previous && [...previous].some(id => !byId.has(id))
      ? new Set([...previous].filter(id => byId.has(id))) : previous)
  }, [byId, importing, ready])
  const toggleItem = (id: string) => setSelection(previous => {
    if (!previous) return previous
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  return (
    <div data-history-glass={glass || undefined} className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        <div className={selection ? styles.selectionTitle : styles.appName}>
          {glass && !selection && <span className={styles.glassMark} aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 2.1c.35 3.4 2.1 5.15 5.5 5.5-3.4.35-5.15 2.1-5.5 5.5-.35-3.4-2.1-5.15-5.5-5.5 3.4-.35 5.15-2.1 5.5-5.5Z"/>
            </svg>
          </span>}
          {selection ? labels.select : t('appName')}
        </div>
        {selection ? (
          <IconButton size="m" icon={<IconCloseOutline16 />} aria-label={labels.done} disabled={deleting} onClick={() => setSelection(null)} />
        ) : (
          <IconButton
            size="m"
            icon={<IconPanelLeftOutline16 />}
            tooltip={t('collapseSiderbarButton')}
            tooltipPlacement="bottom"
            onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
          />
        )}
      </div>
      {!selection ? <div className={styles.actions}>
        <button type="button" className={styles.newChat} onClick={() => {
          const close = onOpenChat ?? closeMobileSider
          newChat()
          close()
        }}>
          <span className={styles.newChatIcon}><NewChatIcon /></span>
          {t('newChat')}
        </button>
        {sessions.length > 0 && <IconButton size="m" icon={<SelectConversationsIcon />} tooltip={labels.select}
          aria-label={labels.select} disabled={importing} onClick={() => setSelection(new Set())} />}
      </div> : <div className={styles.selectionSpacer} aria-hidden="true" />}
      <div className={styles.listWrap}>
        <div ref={list} className={styles.list}>
          {sections.map(({mode, count, groups}) => {
            if (!count && (!allowAgent || !sessions.length)) return null
            const id = modeId + mode
            const chosen = selected.filter(key => (byId.get(key)?.agentMode === true) === (mode === 'agent')).length
            return <section key={mode} data-history-mode={mode} aria-label={labels[mode]}>
              <button type="button" className={styles.modeHeader} aria-expanded={!folded[mode]}
                aria-controls={id} onClick={event => {
                  // An anchored heading may currently be far below the start of its section.
                  const section = event.currentTarget.parentElement
                  if (!folded[mode] && list.current && section) {
                    list.current.scrollTop = Math.min(list.current.scrollTop, section.offsetTop)
                  }
                  toggleMode(mode)
                }}>
                <ModeGlyph mode={mode} />
                <span>{labels[mode]}</span>
                <small>{chosen ? labels.selected + ' ' + chosen + ' / ' : ''}{count}</small>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <path d="m5.5 3 5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <div id={id} hidden={folded[mode]}>
                {groups.map((group) => (
                  <div key={group.key} className={styles.section}>
                    <div className={styles.sectionHeader}>{group.label}</div>
                    {group.rows.map(({ session, depth, hasChildren }) => (
                      <SessionItem
                        key={session.id}
                        session={session}
                        active={session.id === activeId}
                        pinned={pinned.has(session.id)}
                        depth={depth}
                        expanded={hasChildren ? !collapsed.has(session.id) : undefined}
                        onExpand={() => toggleBranch(session.id)}
                        selected={selection?.has(session.id)}
                        onToggle={() => toggleItem(session.id)}
                        onDelete={() => requestSessionDeletion([session.id])}
                        onOpenChat={onOpenChat}
                        onExport={exporting || importing || deleting ? undefined : () => { void exportSelected([session.id]) }}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </section>
          })}
        </div>
      </div>
      {selection ? (
        <div className={styles.bulkActions} aria-label={labels.select}>
          <span className={styles.selectionCount} aria-live="polite">{labels.selected}: {selected.length}</span>
          <div className={styles.bulkButtons}>
            <Button variant="outlined" size="m" disabled={selected.length === 0 || importing || deleting || exporting}
              aria-label={labels.exportSelected} onClick={() => { void exportSelected(selected) }}>
              <IconDownloadOutline16 />{exporting ? labels.exporting : labels.exportShort}
            </Button>
            <Button variant="outlined" size="m" disabled={selected.length === 0 || importing || deleting}
              onClick={() => { setPinnedSessions(selected, !unpin); setSelection(null) }}>
              <PinIcon />{unpin ? labels.unpin : labels.pinned}
            </Button>
            <Button variant="dangerOutlined" size="m" disabled={selected.length === 0 || importing || deleting}
              onClick={() => requestSessionDeletion(selected, () => setSelection(null))}>
              <IconTrashOutline16 />{t('delete')}
            </Button>
          </div>
        </div>
      ) : <div className={styles.bottom}>
        <SidebarChatSync/>
      </div>}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭。 */
export const MobileSider = () => {
  useEdgeSwipe()
  const open = useMobileSider((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <>
      <div className={styles.drawerMask} data-mobile-drawer-mask="left" onClick={closeMobileSider} />
      <div className={styles.drawer} data-mobile-drawer="left">
        <Sider mobile />
      </div>
    </>
  )
}
