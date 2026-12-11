import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import type { Session } from '../../services/chat/types.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { ChatStatus } from '../telemetry/ChatStatus.js'
import { OfficialKeyHint } from '../settings/OfficialKeyHint.js'
import { MessageList } from '../messages/MessageList.js'
import { DetailsToggle } from '../details/ConversationDetails.js'
import { CreateBranchButton } from './CreateBranchButton.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './SessionView.module.css'

/** 会话页：标题栏（移动端为顶栏）+ 消息列表，输入框吸底 */
export const SessionView = ({
  session,
  streaming,
  siderCollapsed,
  detailsOpen,
  onToggleDetails,
}: {
  session: Session
  streaming: boolean
  siderCollapsed: boolean
  detailsOpen: boolean
  onToggleDetails: () => void
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const title = session.title || t('untitledChat')
  const details = <DetailsToggle narrow={isMobile} open={detailsOpen} onClick={onToggleDetails} />
  const branch = <CreateBranchButton key={session.id} sessionId={session.id} narrow={isMobile} />
  return (
    <div className={styles.view}>
      {isMobile ? (
        <MobileHeader title={title} details={details} branch={branch} />
      ) : (
        <div className={styles.header}>
          <div className={clsx(styles.title, siderCollapsed && styles.withCollapsedSider)}>
            {title}
          </div>
          <div className={styles.headerActions}>{details}{branch}</div>
        </div>
      )}
      <MessageList
        session={session}
        streaming={streaming}
        footer={
          <div className={styles.inputContainer}>
            <OfficialKeyHint />
            <ChatInput sessionId={session.id} />
            <ChatStatus key={session.id} session={session} />
          </div>
        }
      />
    </div>
  )
}
