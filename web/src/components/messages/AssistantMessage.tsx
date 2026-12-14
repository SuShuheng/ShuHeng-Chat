import {AgentProgress} from './AgentProgress.js'
import { useSettings } from '../../services/settings.js'
import { useModelCatalog } from '../../services/models/catalog.js'
import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { IconRefreshOutline16, IconWarningOutline16 } from '../base/icons.js'
import { describeReply } from '../../services/chat/describe.js'
import { allowedReplyAction, regenerateReply, useChatStore } from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type { AssistantMessage as AssistantMessageType } from '../../services/chat/types.js'
import { recoverLegacyMagpieSummary } from '../../services/chat/publicSummaryReply.js'
import { isNative } from '../../services/api/nativeBridge.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { IconButton } from '../base/IconButton.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import { ReplyActions } from './ReplyActions.js'
import { artifactTitle } from '../../services/chat/codePreview.js'
import {useRenderActivity} from '../../services/chat/renderActivity.js'
import type { RenderRevision } from '../../services/chat/renderArtifacts.js'
import { CodeBlock } from '../markdown/CodeBlock.js'
import { deliveredImageSlots, OrderedImageDelivery, TurnTrace } from './TurnTrace.js'
import { useReplyView } from './useReplyView.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import styles from './AssistantMessage.module.css'
import { WorkOrb } from './WorkOrb.js'

const TOP_UP_URL = 'https://platform.deepseek.com/top_up'

export const AssistantMessage = memo(function AssistantMessage({
  sessionId,
  message: storedMessage,
  renders,
  streaming,
  busy,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: AssistantMessageType
  renders?:ReadonlyMap<string,RenderRevision>
  isLast: boolean
  streaming: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const replyTextSize = useSettings(s=>s.textSize)
  const locale = useSettings(s=>s.locale)
  const binding = useChatStore(state=>state.sessionCache[sessionId]?.modelBinding)
  const message=useMemo(()=>recoverLegacyMagpieSummary(storedMessage,binding),[storedMessage,binding])
  const view = useReplyView(message, streaming)
  const panelEntry = useSearchPanel((state) => state.entry)
  const imageJob = message.imageJob
  const notice = streaming || imageJob ? null : describeReply(message)
  // 安全拒绝：已下发的思考与正文按协议丢弃，只显示模板答复。
  const refused = message.stopReason === 'refusal'
  const recoveryAction=useModelCatalog(()=>allowedReplyAction(sessionId,message))
  const answer = refused ? null : view.answer
  const billingAnswer = message.billingReview === true || message.billing?.some(call => call.purpose === 'prompt-assistance')
  const wasStreaming=useRef(streaming)
  useEffect(()=>{if(streaming)wasStreaming.current=true},[streaming])
  const ordered=message.deliveryRefs
  const slots = ordered ? {'[shuheng:generated-images]':null,'[shuheng:edited-images]':null} :
    !refused && imageJob ? deliveredImageSlots({message,streaming,sessionId,busy,locale}) : undefined
  const responseText = [answer?.text, notice?.presentation === 'response' ? notice.text : null]
    .filter(Boolean)
    .join('\n\n')
  const toolActivity=useRenderActivity(message.id)
  const waiting = streaming && !toolActivity.length && !imageJob && !answer && !message.responseSummary && !(message.appToolTrace??message.renderTrace)?.length &&
    !message.blocks.some(block => block.type === 'server_tool_use' ||
      (block.type === 'text' && !!block.text.trim()) ||
      (block.type === 'thinking' && (!message.responses || block.responsePlainThinking) && !!block.thinking.trim()))
  const connecting = locale === 'en-US' ? 'Connecting....' : locale === 'zh-TW' ? '連線中…' : '连接中…'
  const summaryEntry = `${message.id}-summary`
  return (
    <div className={styles.message} data-conversation-message={message.id} data-model-reply
      style={{'--reply-text-scale': replyTextSize / 100} as CSSProperties}>
      {!streaming&&message.agentPlan&&<AgentProgress plan={message.agentPlan}/>}
      {billingAnswer && streaming && !answer && <p role="status" className={styles.notice}>{locale==='en-US'?'Reviewing the redacted billing summary…':locale==='zh-TW'?'正在分析脫敏帳單…':'正在分析脱敏账单…'}</p>}
      {refused || billingAnswer || waiting ? null : (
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
          disableLink={billingAnswer===true}
          allowCodePreview={billingAnswer===true || (message.artifactTools ? false : undefined)}
          sources={view.sources}
        />
      ) : null}
      {imageJob && message.imageSummary ? <div className={styles.notice} role="status">
        {message.imageSummary==='pending'
          ? (locale==='en-US'?'Preparing the reply…':locale==='zh-TW'?'正在撰寫回覆…':'正在撰写回复…')
          : (locale==='en-US'?'The image is available, but the chat reply did not finish.':locale==='zh-TW'?'圖片已返回，但對話模型未完成正文回覆。':'图片已返回，但对话模型未完成正文回复。')}
      </div> : null}
      {!answer && slots && !ordered ? Object.entries(slots).map(([key,value])=><div key={key}>{value}</div>) : null}
      {!refused && !streaming && ordered?.length ? <div data-ordered-delivery>{ordered.map((ref,index)=>{
        if(ref.kind!=='render')return <OrderedImageDelivery key={index} ids={ref.kind==='image'?[ref.id]:ref.ids}
          message={message} sessionId={sessionId} busy={busy}/>
        const render=renders?.get(ref.id)
        if(!render)return null
        const fresh=wasStreaming.current && message.status==='done' &&
          message.renderRevisions?.some(item=>item.id===render.id)
        return <CodeBlock key={ref.id} code={render.source} infostring={render.kind} sealed artifacts live={Boolean(fresh)}
          autoOpenKey={fresh ? message.id+':'+ref.id : undefined} explicitArtifact={{
          id:render.id,kind:render.kind,code:render.source,name:render.title??artifactTitle(render.kind,render.source),
          renderRef:{id:render.id,sessionId},
        }}/>
      })}</div> : null}
      {waiting && !billingAnswer && <div className="work-connecting" role="status" data-turn-connecting>
        <WorkOrb mode="connecting" /><span>{connecting}</span>
      </div>}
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
          <ReplyActions message={message} text={responseText} refused={refused} />
          {!imageJob && recoveryAction ? <IconButton
            icon={<IconRefreshOutline16 />}
            tooltip={t(recoveryAction)}
            tooltipPlacement="bottom"
            disabled={busy || refused}
            onClick={() => {
              stopReadAloud()
              regenerateReply(sessionId, message.id)
            }}
          /> : null}
        </div>
      )}
    </div>
  )
})
