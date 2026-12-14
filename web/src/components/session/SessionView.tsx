import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import type { Session } from '../../services/chat/types.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { ChatStatus } from '../telemetry/ChatStatus.js'
import { OfficialKeyHint } from '../settings/OfficialKeyHint.js'
import { MessageList } from '../messages/MessageList.js'
import { AutoReadButton } from './AutoReadButton.js'
import { CreateBranchButton } from './CreateBranchButton.js'
import { HeaderMarquee } from './HeaderMarquee.js'
import { AgentTodoCapsule } from './AgentTodoCapsule.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './SessionView.module.css'

/** 会话页：标题栏（移动端为顶栏）+ 消息列表，输入框吸底 */
export const SessionView = ({
  session,
  streaming,
  siderCollapsed,
  onViewTree,
}: {
  session: Session
  streaming: boolean
  siderCollapsed: boolean
  onViewTree: () => void
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const title = session.title || t('untitledChat')
  const speech = <AutoReadButton narrow={isMobile} />
  const branch = <CreateBranchButton key={session.id} sessionId={session.id} narrow={isMobile} onViewTree={onViewTree} />
  const todo = <AgentTodoCapsule session={session} streaming={streaming} />
  return (
    <div className={styles.view}>
      {isMobile ? (
        <MobileHeader title={title} details={speech} branch={branch} todo={todo} />
      ) : (
        <div className={styles.header} data-chat-header="wide">
          <div className={clsx(styles.title, siderCollapsed && styles.withCollapsedSider)} data-chat-title>
            <HeaderMarquee text={title}/>
          </div>
          {todo}
          <div className={styles.headerActions}>{speech}{branch}</div>
        </div>
      )}
      <MessageList
        session={session}
        streaming={streaming}
        footer={
          <div className={styles.inputContainer}>
            <OfficialKeyHint />
            <ChatInput sessionId={session.id} />
            <ChatStatus key={session.id} session={session} streaming={streaming} />
          </div>
        }
      />
    </div>
  )
}
