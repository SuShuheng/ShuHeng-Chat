import clsx from 'clsx'
import { memo, useRef, useState, type CSSProperties } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { IconDownloadOutline16, IconEditOutline16, IconEllipsisOutline16, IconTrashOutline16 } from '../base/icons.js'
import { createSessionBranch, renameSession, selectSession, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { BranchIcon, PinIcon, useSiderLabels } from './siderLabels.js'
import { setPinnedSessions } from './pinnedSessions.js'
import { showToast } from '../base/toastState.js'
import { expandBranches } from './branchExpansion.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './SessionItem.module.css'

export const SessionItem = memo(function SessionItem({
  session,
  active,
  onDelete,
  pinned,
  depth,
  expanded,
  onExpand,
  selected,
  onToggle,
  onOpenChat,
  onExport,
}: {
  session: SessionSummary
  active: boolean
  onDelete: () => void
  pinned: boolean
  depth: number
  expanded: boolean | undefined
  onExpand: () => void
  selected: boolean | undefined
  onToggle: () => void
  onOpenChat?: () => void
  onExport?: () => void
}) {
  const t = useTranslate()
  const labels = useSiderLabels()
  // Track the process, not the currently selected conversation or cached message status.
  const running = useChatStore(state => Object.hasOwn(state.streaming, session.id))
  const indicator = running ? <span className={styles.runningRing} role="img"
    aria-label={labels.running} title={labels.running} data-testid="session-running" /> : null
  const [editing, setEditing] = useState(false)
  const creating = useRef(false)
  const displayTitle = session.title || t('untitledChat')
  const indent = { '--branch-indent': Math.min(depth, 7) * 10 + 'px' } as CSSProperties
  const open = () => {
    if (selected !== undefined) { onToggle(); return }
    const close = onOpenChat ?? closeMobileSider
    selectSession(session.id)
    close()
  }
  const branch = async () => {
    if (creating.current) return
    creating.current = true
    try {
      if (await createSessionBranch(session.id)) {
        const close = onOpenChat ?? closeMobileSider
        expandBranches([session.id])
        close()
      } else {
        showToast(labels.branchFailed)
      }
    } catch {
      showToast(labels.branchFailed)
    } finally {
      creating.current = false
    }
  }

  if (editing) {
    const finish = (title: string) => {
      setEditing(false)
      if (title.trim() && title.trim() !== displayTitle) {
        renameSession(session.id, title.trim())
      }
    }
    return (
      <div style={indent} className={styles.editorInset} data-session-depth={depth}>
        <input
        className={styles.renameInput}
        aria-label={t('sessionItemMenuRenameOption')}
        defaultValue={displayTitle}
        autoFocus
        onFocus={(event) => event.target.select()}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            finish(event.currentTarget.value)
          } else if (event.key === 'Escape') {
            setEditing(false)
          }
        }}
        />
        {indicator}
      </div>
    )
  }

  return (
    <div
      className={clsx(styles.item, depth > 0 && styles.nested,
        selected === undefined && active && styles.active, selected !== undefined && styles.choice)}
      style={indent}
      data-session-id={session.id}
      data-session-depth={depth}
      data-parent-session-id={session.branch?.parentSessionId}
      onClick={open}
    >
      <input type="checkbox" hidden={selected === undefined} aria-label={displayTitle}
        checked={selected ?? false} onClick={(event) => event.stopPropagation()} onChange={onToggle} />
      {expanded !== undefined ? (
        <button type="button" className={styles.disclosure} hidden={selected !== undefined} aria-expanded={expanded}
          title={expanded ? labels.collapse : labels.expand}
          aria-label={(expanded ? labels.collapse : labels.expand) + ': ' + displayTitle}
          onClick={event => { event.stopPropagation(); onExpand() }}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={expanded ? 'm3.5 5.5 3.5 3.5 3.5-3.5' : 'm5.5 3.5 3.5 3.5-3.5 3.5'} />
          </svg>
        </button>
      ) : selected === undefined && depth > 0 ? <span className={styles.branchMark}><BranchIcon /></span> : null}
      {/* Keep the same touch target mounted when a two-finger sweep enters selection. */}
      <button className={styles.titleButton} type="button"
        tabIndex={selected === undefined ? 0 : -1}
        aria-current={selected === undefined && active ? 'page' : undefined}
        onClick={event => { event.stopPropagation(); open() }} title={displayTitle}>{displayTitle}</button>
      {depth > 0 && pinned && selected === undefined ? <span className={styles.pinMark} title={labels.pinned}><PinIcon /></span> : null}
      <div className={styles.action} hidden={selected !== undefined} onClick={(event) => event.stopPropagation()}>
        <Menu
          options={[
            {
              key: 'rename',
              label: t('sessionItemMenuRenameOption'),
              icon: <IconEditOutline16 />,
              onSelect: () => setEditing(true),
            },
            {
              key: 'pin',
              label: pinned ? labels.unpin : labels.pin,
              icon: <PinIcon />,
              onSelect: () => setPinnedSessions([session.id], !pinned),
            },
            {
              key: 'branch',
              label: labels.branch,
              icon: <BranchIcon />,
              onSelect: () => { void branch() },
            },
            ...(onExport ? [{
              key: 'export', label:labels.exportOne, icon:<IconDownloadOutline16 />, onSelect:onExport,
            }] : []),
            {
              key: 'delete',
              label: t('delete'),
              icon: <IconTrashOutline16 />,
              danger: true,
              onSelect: onDelete,
            },
          ]}
        >
          {({ toggle }) => (
            <IconButton icon={<IconEllipsisOutline16 />} aria-label={t('more')} onClick={toggle} />
          )}
        </Menu>
      </div>
      {indicator}
    </div>
  )
})
