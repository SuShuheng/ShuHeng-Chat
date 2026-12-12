import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { isAndroid } from '../../services/api/nativeBridge.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { createSessionBranch, useChatStore } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import styles from './BranchMenu.module.css'

const labels = {
  'zh-CN': { menu: '分支', tree: '查看树状图', create: '新建分支', failed: '没能新建分支，请重试。' },
  'zh-TW': { menu: '分支', tree: '查看樹狀圖', create: '新增分支', failed: '無法新增分支，請重試。' },
  'en-US': { menu: 'Branches', tree: 'View branch tree', create: 'New branch', failed: 'Could not create a branch. Try again.' },
} as const

const CreateBranchIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.5 6.6v7.1A2.3 2.3 0 0 0 7.8 16H13M13.5 8.2h5m-2.5-2.5v5" />
    <circle cx="5.5" cy="4.5" r="1.95" />
    <circle cx="15" cy="16" r="1.95" />
  </svg>
)

export const ANDROID_BRANCH_BUTTON_ID = 'conversation-branch-menu'

export const CreateBranchButton = ({ sessionId, narrow, onViewTree }: {
  sessionId: string; narrow: boolean; onViewTree: () => void
}) => {
  const t = labels[useSettings(state => state.locale)]
  const importing = useChatStore(state => state.importingHistory)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const create = async () => {
    if (pending.current || importing) return
    pending.current = true
    setBusy(true)
    try {
      if (!await createSessionBranch(sessionId)) showToast(t.failed)
    } catch {
      showToast(t.failed)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  if (isAndroid) return <BranchMenu narrow={narrow} t={t}
    busy={busy || importing} create={() => { void create() }} onViewTree={onViewTree} />

  return <IconButton size={narrow ? 'xl' : 'm'} tone="primary" icon={<CreateBranchIcon />}
    id="conversation-create-branch" aria-label={t.create} tooltip={t.create}
    tooltipPlacement="bottom" aria-busy={busy} disabled={busy || importing}
    onClick={() => { void create() }} />
}

const BranchIcon = () => <svg width="20" height="20" viewBox="0 0 20 20" fill="none"
  stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M5 6v8m0-2c0-4 4-3 8-5" />
  <circle cx="5" cy="4.5" r="1.5" /><circle cx="5" cy="15.5" r="1.5" /><circle cx="14.5" cy="6" r="1.5" />
</svg>

const BranchMenu = ({ narrow, t, busy, create, onViewTree }: {
  narrow: boolean; t: (typeof labels)[keyof typeof labels]; busy: boolean
  create: () => void; onViewTree: () => void
}) => {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open, { align: 'end', offset: 6, minSpace: 104, maxHeight: 160 },
  )
  const close = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) anchorRef.current?.querySelector('button')?.focus({ preventScroll: true })
  }
  useDismiss(open, [anchorRef, floatingRef], () => {
    close(Boolean(floatingRef.current?.contains(document.activeElement)))
  })
  useEffect(() => {
    if (!open) return
    floatingRef.current?.querySelector('button')?.focus({ preventScroll: true })
    const back = (event: Event) => {
      if (event.defaultPrevented || document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      setOpen(false)
      anchorRef.current?.querySelector('button')?.focus({ preventScroll: true })
    }
    document.addEventListener('seekdeck:android-back', back)
    return () => document.removeEventListener('seekdeck:android-back', back)
  }, [open, anchorRef, floatingRef])
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const { key } = event
    if (key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(true); return
    }
    if (key === 'Tab') { close(true); return }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return
    event.preventDefault()
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 :
      (current + (key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
    items[next]?.focus({ preventScroll: true })
  }
  return <>
    <span ref={anchorRef} className={styles.anchor}>
      <IconButton size={narrow ? 'xl' : 'm'} tone="primary" icon={<BranchIcon />}
        id={ANDROID_BRANCH_BUTTON_ID} aria-label={t.menu} aria-haspopup="menu"
        aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(value => !value)} />
    </span>
    {open && createPortal(<div id={id} ref={floatingRef} role="menu" aria-label={t.menu}
      className={styles.menu} style={position ?? { visibility: 'hidden' }} onKeyDown={keys}>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => { close(true); onViewTree() }}>
        <BranchIcon />{t.tree}
      </button>
      <button type="button" role="menuitem" tabIndex={-1} disabled={busy} aria-busy={busy}
        onClick={() => { close(true); create() }}>
        <CreateBranchIcon />{t.create}
      </button>
    </div>, document.body)}
  </>
}
