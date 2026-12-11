import { useSettings } from '../../services/settings.js'
import { useModelCatalog } from '../../services/models/catalog.js'
import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, type CSSProperties } from 'react'
import { IconRefreshOutline16, IconWarningOutline16 } from '../base/icons.js'
import { describeReply } from '../../services/chat/describe.js'
import { allowedReplyAction, regenerateReply } from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type { AssistantMessage as AssistantMessageType } from '../../services/chat/types.js'
import { isNative } from '../../services/api/nativeBridge.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { IconButton } from '../base/IconButton.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import { ReadAloudButton } from './ReadAloudButton.js'
import { CopyButton } from './CopyButton.js'
import { MessageBilling } from './MessageBilling.js'
import { ReplyPerformance } from '../telemetry/ReplyPerformance.js'
import { deliveredImageSlots, TurnTrace } from './TurnTrace.js'
import { useReplyView } from './useReplyView.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import styles from './AssistantMessage.module.css'

const TOP_UP_URL = 'https://platform.deepseek.com/top_up'

export const AssistantMessage = memo(function AssistantMessage({
  sessionId,
  message,
  isLast,
  streaming,
  busy,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: AssistantMessageType
  isLast: boolean
  streaming: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const replyTextSize = useSettings(s=>s.textSize)
  const locale = useSettings(s=>s.locale)
  const view = useReplyView(message, streaming)
  const panelEntry = useSearchPanel((state) => state.entry)
  const imageJob = message.imageJob
  const notice = streaming || imageJob ? null : describeReply(message)
  // 安全拒绝：已下发的思考与正文按协议丢弃，只显示模板答复。
  const refused = message.stopReason === 'refusal'
  const recoveryAction=useModelCatalog(()=>allowedReplyAction(sessionId,message))
  const answer = refused ? null : view.answer
  const slots = !refused && imageJob ? deliveredImageSlots({message,streaming,sessionId,busy,locale}) : undefined
  const responseText = [answer?.text, notice?.presentation === 'response' ? notice.text : null]
    .filter(Boolean)
    .join('\n\n')
  const copyText = responseText || notice?.text
  const waiting = !imageJob && streaming && view.steps.length === 0 && !view.answer && !message.thinking
  const summaryEntry = `${message.id}-summary`
  return (
    <div className={styles.message} data-conversation-message={message.id} data-model-reply
      style={{'--reply-text-scale': replyTextSize / 100} as CSSProperties}>
      {refused ? null : (
        <TurnTrace message={message} view={view} streaming={streaming}
          sessionId={sessionId} busy={busy} hasResponse={!!responseText} />
      )}
      {answer ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={answer.markdown}
          slots={slots}
          loading={streaming}
          cacheKey={message.id}
          disableLink={false}
          sources={view.sources}
        />
      ) : null}
      {imageJob && message.imageSummary ? <div className={styles.notice} role="status">
        {message.imageSummary==='pending'
          ? (locale==='en-US'?'Preparing the reply…':locale==='zh-TW'?'正在撰寫回覆…':'正在撰写回复…')
          : (locale==='en-US'?'The image is available, but the chat reply did not finish.':locale==='zh-TW'?'圖片已返回，但對話模型未完成正文回覆。':'图片已返回，但对话模型未完成正文回复。')}
      </div> : null}
      {!answer && slots ? Object.entries(slots).map(([key,value])=><div key={key}>{value}</div>) : null}
      {waiting ? (
        <div className={styles.waiting}>
          {[0, 1, 2].map((index) => (
            <span key={index} className={styles.waitingDot} />
          ))}
        </div>
      ) : null}
      {notice?.presentation === 'response' ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={notice.text}
          loading={false}
          cacheKey={`${message.id}-template`}
          disableLink={false}
        />
      ) : notice ? (
        <div className={styles.notice}>
          <IconWarningOutline16 />
          <span>
            {notice.text}
            {notice.action === 'apiKey' && isNative ? <> {t('providerMissing')}</> : null}
            {notice.action === 'apiKey' && !isNative ? (
              <>
                {' '}
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => openSettings('data')}
                >
                  {t('changeApiKey')}
                </button>
              </>
            ) : null}
            {notice.action === 'topUp' ? (
              <>
                {' '}
                <a
                  className={styles.noticeAction}
                  href={TOP_UP_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('topUp')}
                </a>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {!streaming && !refused && view.searchResults.length > 0 ? (
        <div
          className={clsx(styles.summary, panelEntry === summaryEntry && styles.summaryActive)}
          onClick={() => toggleSearchPanel(summaryEntry, view.searchResults)}
        >
          <SiteThumbnails sources={view.searchResults} />
          <span>
            {t(
              view.searchResults.length === 1 ? 'messageSearchSummary' : 'messageSearchSummaries',
              { count: view.searchResults.length }
            )}
          </span>
        </div>
      ) : null}
      {streaming ? null : (
        <div className={styles.bottom}>
          <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          {!imageJob && <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
            {copyText ? <CopyButton text={copyText} /> : null}
            {responseText && !refused ? (
              <ReadAloudButton messageId={message.id} text={responseText} />
            ) : null}
            {recoveryAction && <IconButton
              icon={<IconRefreshOutline16 />}
              tooltip={t(recoveryAction)}
              tooltipPlacement="bottom"
              disabled={busy || refused}
              onClick={() => {
                stopReadAloud()
                regenerateReply(sessionId, message.id)
              }}
            />}
          </div>}
          <div className={styles.messageMetrics}>
            <MessageBilling key={message.id} message={message} />
            {answer && !refused && <ReplyPerformance key={message.id} message={message} />}
          </div>
        </div>
      )}
    </div>
  )
})
