import { useRef, useState } from 'react'
import { createSessionBranch, useChatStore } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'

const labels = {
  'zh-CN': { create: '新建分支', failed: '没能新建分支，请重试。' },
  'zh-TW': { create: '新增分支', failed: '無法新增分支，請重試。' },
  'en-US': { create: 'New branch', failed: 'Could not create a branch. Try again.' },
} as const

const CreateBranchIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.5 6.6v7.1A2.3 2.3 0 0 0 7.8 16H13M13.5 8.2h5m-2.5-2.5v5" />
    <circle cx="5.5" cy="4.5" r="1.95" />
    <circle cx="15" cy="16" r="1.95" />
  </svg>
)

export const CreateBranchButton = ({ sessionId, narrow }: { sessionId: string; narrow: boolean }) => {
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
  return <IconButton size={narrow ? 'xl' : 'm'} tone="primary" icon={<CreateBranchIcon />}
    id="conversation-create-branch" aria-label={t.create} tooltip={t.create}
    tooltipPlacement="bottom" aria-busy={busy} disabled={busy || importing}
    onClick={() => { void create() }} />
}
