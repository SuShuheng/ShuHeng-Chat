import { useRef, useState } from 'react'
import { create } from 'zustand'
import { useTranslate } from '../../i18n/index.js'
import { planSessionDeletion, type SessionDeletionPlan } from '../../services/chat/branches.js'
import { removeSessions, useChatStore } from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { useSiderLabels } from '../sider/siderLabels.js'

type DeletionRequest = { plan: SessionDeletionPlan; onSuccess?: () => void }
export const useSessionDeletion = create<{ request: DeletionRequest | null }>(() => ({ request: null }))

export const requestSessionDeletion = (ids: string[], onSuccess?: () => void) => {
  const state = useChatStore.getState()
  if (state.importingHistory || useSessionDeletion.getState().request) return
  const plan = planSessionDeletion(ids, state.sessions)
  if (plan.ids.length) useSessionDeletion.setState({ request: { plan, onSuccess } })
}

/** Both sidebars use the same confirmation and data-layer deletion rules. */
export const SessionDeletionDialog = () => {
  const t = useTranslate()
  const labels = useSiderLabels()
  const request = useSessionDeletion(state => state.request)
  const importing = useChatStore(state => state.importingHistory)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  if (!request) return null
  const { plan, onSuccess } = request
  const bulk = plan.roots.length > 1
  const name = plan.title?.trim() || t('deleteBranchUntitled')
  const close = () => {
    if (!busy.current) useSessionDeletion.setState({ request: null })
  }
  return (
    <Modal
      title={bulk ? labels.bulkDelete : plan.cascades ? t('deleteBranchTreeTitle')
        : plan.branch ? t('deleteBranchAction') : t('deleteSessionModalContentTitle')}
      onClose={close}
      footer={<>
        <Button variant="outlined" autoFocus disabled={pending} onClick={close}>{t('cancel')}</Button>
        <Button variant="danger" disabled={pending || importing} onClick={async () => {
          if (busy.current) return
          busy.current = true
          setPending(true)
          try {
            if (await removeSessions(plan)) onSuccess?.()
            else showToast({ key: 'deleteBranchScopeChanged', type: 'error' })
          } finally {
            busy.current = false
            setPending(false)
            close()
          }
        }}>
          {plan.cascades ? t(bulk ? 'deleteBranchTreeBulkConfirm' : 'deleteBranchTreeConfirm') : t('delete')}
        </Button>
      </>}
    >
      {plan.cascades
        ? t(bulk ? 'deleteBranchTreeBulkDescription' : 'deleteBranchTreeDescription', { title: name, count: plan.ids.length })
        : bulk ? labels.confirmation : plan.branch
          ? t('deleteBranchLeafDescription', { title: name }) : t('deleteSessionWithFilesDescription')}
    </Modal>
  )
}
