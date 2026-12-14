import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  IconBrowseOutline16,
  IconBrowseWarningOutline16,
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  IconCheckedOutline14,
  IconCloseFill14,
  IconLinkOutline16,
  IconRightUpOutline14,
  IconSearchOutline16,
  IconSearchWarningOutline16,
  IconThinkOutline16,
} from '../base/icons.js'
import { useSettings } from '../../services/settings.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { ThinkingPreview } from './ThinkingPreview.js'
import { readSummaryMarkdown } from './summaryMarkdown.js'
import { WorkOrb } from './WorkOrb.js'
import { processSeconds } from '../../services/chat/processDuration.js'
import {
  getAreaTitle,
  getTotalThinkingSeconds,
  isDeepSearchKind,
  isImageSearchKind,
  type FindStep,
  type OpenStep,
  type PageItem,
  type ReadLinkStep,
  type ReplyView,
  type SearchStep,
  type Source,
  type Step,
} from '../../services/chat/view.js'
import { Tooltip } from '../base/Tooltip.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import styles from './ReplyArea.module.css'
import './thinking.markdown.css'

/** 进行中时每秒刷新，用于思考用时与搜索词轮播 */
const NarrowBrainIcon = () => (
  <svg data-thinking-brain width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 5a3 3 0 0 0-5.8-1A3.6 3.6 0 0 0 3.8 9.6a4 4 0 0 0 1 6.8A3.5 3.5 0 0 0 12 18.5m0-13.5a3 3 0 0 1 5.8-1 3.6 3.6 0 0 1 2.4 5.6 4 4 0 0 1-1 6.8 3.5 3.5 0 0 1-7.2 2.1V5Z"/>
    <path d="M6.2 4.1c0 1.5.8 2.4 1.9 2.9m9.7-2.9c0 1.5-.8 2.4-1.9 2.9M3.8 9.6c1.1-.2 2.2.1 2.9.9m13.5-.9c-1.1-.2-2.2.1-2.9.9m-12.5 5.9c1.4-.1 2.5-.8 3-2m11.4 2c-1.4-.1-2.5-.8-3-2"/>
  </svg>
)

const useTicker = (active: boolean, interval: number) => {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) {
      return
    }
    const timer = setInterval(() => setTick((value) => value + 1), interval)
    return () => clearInterval(timer)
  }, [active, interval])
  return tick
}

/**
 * 思考与工具步骤的时间线：
 * 开启深度思考时带可折叠的标题（正在思考 / 正在搜索 / 正在浏览网页 / 已思考（用时 N 秒））；
 * 未开启时只有工具步骤（如普通搜索的「已阅读 N 个网页」）。
 */
export const ReplyArea = memo(function ReplyArea({
  message,
  view,
  streaming,
  hasResponse,
  unified = false,
  nested = false,
  liveStatus,
  liveStatusTypewriter=false,
  children,
}: {
  message: AssistantMessage
  view: ReplyView
  streaming: boolean
  hasResponse: boolean
  unified?: boolean
  nested?: boolean
  liveStatus?: string
  liveStatusTypewriter?:boolean
  children?: ReactNode
}) {
  const t = useTranslate()
  const sectionId = useId()
  const thinkingDisplay = useSettings(state => state.thinkingDisplay)
  const locale = useSettings(state => state.locale)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Respect explicit thinking mode, but still show thinking that a provider
  // returned without a matching request flag.
  const thinkingSteps = view.steps.filter((step): step is Extract<Step, { type: 'thinking' }> => step.type === 'thinking')
  const thinking = message.thinking === true || thinkingSteps.length > 0
  const lastStep = view.steps.at(-1)
  const lastThought = thinkingSteps.at(-1)?.blocks.at(-1)
  const currentThought = lastStep?.type === 'thinking' && lastThought
  const thoughtRunning = Boolean(currentThought && currentThought.endedAt === undefined &&
    currentThought.elapsedSeconds === undefined)
  const thoughtEnded = Boolean(lastThought && !thoughtRunning)
  // An explicit end event closes the section even when the final reply has not
  // arrived yet. A newly started reasoning block can open it again.
  const running = unified ? streaming && !hasResponse :
    Boolean(thinking && streaming && (thoughtRunning || (!hasResponse && !thoughtEnded)))
  // The adapter keeps verified displayable plaintext in thinking blocks;
  // actual public summaries stay in their independent header field.
  const rawSummary = unified && message.responses && !(currentThought && currentThought.responsePlainThinking && thoughtRunning)
    ? message.responseSummary : undefined
  const publicSummary = useMemo(() => rawSummary ? readSummaryMarkdown(rawSummary) : undefined, [rawSummary])
  const publicStatus = publicSummary?.text || undefined
  const pending = (nested && running && lastThought && !lastThought.thinking.trim())
  const expandable = Boolean(children || view.steps.length || pending)
  const defaultOpen = running && expandable && (nested || thinkingDisplay === 'expanded')
  const [expansion, setExpansion] = useState<{running:boolean; open:boolean}>()
  const open = expansion?.running === running ? expansion.open : defaultOpen
  if (expansion && expansion.running !== running) setExpansion(undefined)
  useTicker(running && !unified && !open, 1000)
  const followRef = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!open || !running || !scroller) return
    const follow = installThinkingAutoFollow(scroller)
    followRef.current = follow.update
    return () => {
      follow.dispose()
      followRef.current = null
    }
  }, [open, running])
  useLayoutEffect(() => { followRef.current?.() }, [view.steps, children])
  const now = Date.now()
  const compactWork = unified && running
  const processCount = unified ? message.processElapsedSeconds : undefined
  const phaseCount = nested && !running && thoughtEnded ? getTotalThinkingSeconds(view.steps, now) : null
  const workLabel = locale === 'en-US' ? 'Work details' : locale === 'zh-TW' ? '工作詳情' : '工作详情'
  const workDone = (seconds?:number) => locale === 'en-US'
    ? seconds === undefined ? 'Duration unavailable' : 'Took ' + seconds + 's'
    : seconds === undefined ? locale === 'zh-TW' ? '未記錄耗時' : '未记录耗时' : '耗时 ' + seconds + ' 秒'
  const title = unified
    ? running ? workLabel
      : !hasResponse && !streaming && message.status!=='done'
        ? locale === 'en-US' ? 'Work stopped' : locale === 'zh-TW' ? '工作已停止' : '工作已停止'
        : workDone(processCount ?? getTotalThinkingSeconds(view.steps, now) ?? undefined)
    : phaseCount !== null ? t('turnActiveDuration', {count: phaseCount})
    : thinking ? getAreaTitle(view, streaming, now, !running && (hasResponse || (streaming && thoughtEnded))) : null
  const stopped = !streaming && !hasResponse
  const count = running && !open && !unified
    ? (thinkingSteps.length ? getTotalThinkingSeconds(view.steps, now) : null) ??
      processSeconds(message.createdAt, now)
    : null
  const newest = unified ? message.blocks.at(-1) : lastThought
  const waitingForLine = running && newest?.type === 'thinking' && !newest.thinking.trim()
  const latestLine = !waitingForLine && running && (unified || (!open && !liveStatus))
    ? latestThoughtLine(thinkingSteps) : undefined
  const preview = latestLine && !unified ? latestLine + '…' : latestLine
  return (
    <div className={clsx(styles.area, title && styles.areaThinking)} data-thinking-area data-turn-process={unified || undefined} data-narrow-thinking={nested || undefined}>
      {title ? (
        <button type="button" className={styles.title} disabled={!expandable}
          data-work-active={compactWork || undefined}
          aria-label={compactWork ? [workLabel, (liveStatusTypewriter&&liveStatus) || publicStatus || liveStatus || preview].filter(Boolean).join(': ') : undefined}
          aria-expanded={expandable ? open : undefined} aria-controls={expandable ? sectionId : undefined}
          onClick={() => setExpansion({ running, open: !open })}>
          <span className={clsx(styles.titleIcon, stopped && styles.stoppedIcon)} aria-hidden="true">
            {nested ? <NarrowBrainIcon /> : unified ? <WorkOrb mode="working" paused={!running} /> : <IconThinkOutline16 />}
          </span>
          {!compactWork && <span className={styles.titleMeta}>
            <span className={clsx(styles.titleText, running && styles.shimmer)} title={title}>{title}</span>
            {count !== null ? <span className={styles.elapsed}>{t('messageThinkElapsed', { count })}</span> : null}
          </span>}
          {compactWork && liveStatusTypewriter && liveStatus ? <span className={styles.liveStatus} data-turn-live-state>
            <ThinkingPreview loop={false} active={running} leading={compactWork} className={styles.publicStatus} text={liveStatus}/>
          </span> : compactWork && publicStatus ? <ThinkingPreview loop active={running} leading={compactWork} className={styles.publicStatus} text={publicStatus} runs={publicSummary?.runs}/> :
            running && liveStatus ? <span className={styles.liveStatus} title={liveStatus} data-turn-live-state>{liveStatus}</span> :
            unified && preview ? <ThinkingPreview loop={false} active={running && thoughtRunning} leading={compactWork}
              className={clsx(styles.preview,styles.thoughtHeaderPreview)} text={preview}/> :
            preview ? <span className={styles.preview} data-testid="thinking-preview"><bdi>{preview}</bdi></span> : null}
          {expandable && <span className={styles.chevron}>
            {open ? <IconChevronDownOutline14 /> : <IconChevronRightOutline14 />}
          </span>}
        </button>
      ) : null}
      {expandable && <div id={title ? sectionId : undefined} hidden={Boolean(title && !open)}
        ref={title ? scrollRef : undefined}
        tabIndex={title && open ? 0 : undefined}
        className={title ? styles.thinkingSteps : undefined}
        data-testid={title ? nested ? 'narrow-thinking-steps' : 'thinking-steps' : undefined}>
        {open && pending && <div data-thinking-waiting>{t('messageThinkingPending')}</div>}
        {children ?? (!pending && (open || !title) ? view.steps.map((step, index) => (
          <StepItem
            key={stepKey(step, index)}
            step={step}
            message={message}
            sources={view.sources}
            streaming={streaming}
            isLast={index === view.steps.length - 1}
          />
        )) : null)}
      </div>}
    </div>
  )
})

const latestThoughtLine = (steps: readonly Extract<Step, {type: 'thinking'}>[]): string | undefined => {
  for (let i = steps.length - 1; i >= 0; i--) {
    const blocks = steps[i].blocks
    for (let j = blocks.length - 1; j >= 0; j--) {
      const text = blocks[j].thinking.trimEnd()
      if (!text) continue
      const start = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r')) + 1
      // Keep the newest part of a long line without processing all streamed text.
      const tail = Array.from(text.slice(Math.max(start, text.length - 224)).trimStart())
      if (tail.length > 110 || text.length - start > 224)
        return '…' + tail.slice(-109).join('')
      if (tail.length) return tail.join('')
    }
  }
  return undefined
}

const manualScrollPauseMs = 5000
const inputTailMs = 260

/** Follow only the inner scrollport. Native gesture events mark the origin;
 * the timer changes only if that gesture actually moves the scrollTop. */
const installThinkingAutoFollow = (scroller: HTMLDivElement) => {
  const maxTop = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight)
  const position = () => Math.max(0, Math.min(maxTop(), scroller.scrollTop))
  const nearBottom = () => maxTop() - position() <= 2
  let lastPosition = position()
  let lastExtent = maxTop()
  let sinceInput = -Infinity
  let lastManual = -Infinity
  let touching = false
  let scrollbarPointer: number | undefined
  let paused = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancelTimer = () => { clearTimeout(timer); timer = undefined }
  const snap = () => {
    const end = maxTop()
    if (!nearBottom()) scroller.scrollTop = end
    lastPosition = position()
    lastExtent = end
  }
  const resume = () => {
    paused = false
    lastManual = -Infinity
    sinceInput = -Infinity
    cancelTimer()
    snap()
  }
  const update = () => {
    // Programmatic writes and reflow must not reset the inactivity clock.
    if (!paused) snap()
  }
  const manual = () => {
    lastManual = performance.now()
    if (nearBottom()) { resume(); return }
    paused = true
    cancelTimer()
    timer = setTimeout(resume, manualScrollPauseMs)
  }
  const onScroll = () => {
    const now = performance.now()
    const top = position()
    const extent = maxTop()
    const moved = Math.abs(top - Math.min(lastPosition, extent)) > 0.5
    const geometryOnly = Math.abs(extent - lastExtent) > 1 &&
      Math.abs(top - (lastPosition + extent - lastExtent)) <= 1
    lastPosition = top
    lastExtent = extent
    if (!moved || geometryOnly) return
    if (touching || scrollbarPointer !== undefined || now - Math.max(sinceInput,lastManual) < inputTailMs) manual()
    else update()
  }
  const wheel = (e: WheelEvent) => {
    if (e.deltaY !== 0 && !e.ctrlKey) sinceInput = performance.now()
  }
  const startTouch = (e: TouchEvent) => { if (e.touches.length === 1) touching = true }
  const endTouch = () => {
    if (touching) sinceInput = performance.now()
    touching = false
  }
  const pointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || e.button !== 0) return
    const rect = scroller.getBoundingClientRect()
    // Overlay scrollbars don't consume layout width; use the narrow gutter too.
    const likelyGutter = Math.max(8, scroller.offsetWidth - scroller.clientWidth)
    const distance = getComputedStyle(scroller).direction === 'rtl' ? e.clientX - rect.left : rect.right - e.clientX
    if (distance >= 0 && distance <= likelyGutter) {
      scrollbarPointer = e.pointerId
      sinceInput = performance.now()
    }
  }
  const pointerUp = (e: PointerEvent) => {
    if (e.pointerId !== scrollbarPointer) return
    scrollbarPointer = undefined
    sinceInput = performance.now()
  }
  const key = (e: KeyboardEvent) => {
    if (e.target !== scroller || e.altKey || e.metaKey || e.ctrlKey) return
    const before = position()
    const page = Math.max(40, scroller.clientHeight * 0.9)
    const amount: Record<string, number> = {
      ArrowUp:-40, ArrowDown:40, PageUp:-page, PageDown:page,
      Home:-Infinity, End:Infinity, ' ':e.shiftKey ? -page : page,
    }
    if (!Object.hasOwn(amount,e.key)) return
    e.preventDefault() // Do not let a boundary key scroll the outer chat.
    scroller.scrollTop = Math.min(maxTop(),Math.max(0,before + amount[e.key]))
    const after = position()
    if (Math.abs(after - before) > 0.5) {
      lastPosition = after
      lastExtent = maxTop()
      manual()
    }
  }
  const observer = new ResizeObserver(update)
  observer.observe(scroller)
  // Deferred Markdown may commit after this component's layout effect. Its
  // scrollHeight then changes without resizing the capped viewport itself.
  const content = new MutationObserver(update)
  content.observe(scroller, {subtree:true, childList:true, characterData:true})
  scroller.addEventListener('scroll', onScroll, {passive:true})
  scroller.addEventListener('wheel', wheel, {passive:true})
  scroller.addEventListener('touchstart', startTouch, {passive:true})
  scroller.addEventListener('touchend', endTouch, {passive:true})
  scroller.addEventListener('touchcancel', endTouch, {passive:true})
  scroller.addEventListener('pointerdown', pointerDown, {passive:true})
  window.addEventListener('pointerup', pointerUp, {passive:true})
  window.addEventListener('pointercancel', pointerUp, {passive:true})
  scroller.addEventListener('keydown', key)
  snap() // Every expansion while reasoning starts with the latest content.
  return { update, dispose: () => {
    observer.disconnect()
    content.disconnect()
    cancelTimer()
    scroller.removeEventListener('scroll', onScroll)
    scroller.removeEventListener('wheel', wheel)
    scroller.removeEventListener('touchstart', startTouch)
    scroller.removeEventListener('touchend', endTouch)
    scroller.removeEventListener('touchcancel', endTouch)
    scroller.removeEventListener('pointerdown', pointerDown)
    window.removeEventListener('pointerup', pointerUp)
    window.removeEventListener('pointercancel', pointerUp)
    scroller.removeEventListener('keydown', key)
  }}
}

const stepKey = (step: Step, index: number) =>
  step.type === 'thinking' || step.type === 'search'
    ? step.key
    : `${step.type}-${index}`

const StepItem = ({
  step,
  message,
  sources,
  streaming,
  isLast,
}: {
  step: Step
  message: AssistantMessage
  sources: Source[]
  streaming: boolean
  isLast: boolean
}) => {
  switch (step.type) {
    case 'thinking': {
      const lastBlock = step.blocks.at(-1)
      const thinking =
        streaming && lastBlock?.startedAt !== undefined && lastBlock.endedAt === undefined
      return (
        <ContentItem isLast={isLast} active={thinking}>
          <Markdown
            content={step.blocks.map((block) => block.thinking).join('')}
            loading={thinking}
            cacheKey={`${message.id}-${step.key}`}
            disableLink
          />
        </ContentItem>
      )
    }
    case 'search':
      return <SearchRow step={step} message={message} streaming={streaming} isLast={isLast} />
    case 'open':
      return <OpenRow step={step} sources={sources} isLast={isLast} />
    case 'find':
      return <FindRow step={step} isLast={isLast} />
    case 'read_link':
      return <ReadLinkRow step={step} isLast={isLast} />
    default:
      return null
  }
}

/** 思考或过程性文字：左侧圆点 + 竖线，小号 markdown */
const ContentItem = ({
  children,
  active,
  isLast,
}: {
  children: ReactNode
  active: boolean
  isLast: boolean
}) => (
  <div className={clsx(styles.content, 'ds-think-content', isLast && styles.lastItem)}>
    <span className={styles.dot}>
      <span className={clsx(styles.dotInner, !active && styles.inactive)} />
    </span>
    {children}
  </div>
)

/** 搜索：普通搜索为「已阅读 N 个网页」，边想边搜为「搜索到 N 个网页」，点击打开搜索结果 */
const SearchRow = ({
  step,
  message,
  streaming,
  isLast,
}: {
  step: SearchStep
  message: AssistantMessage
  streaming: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const entry = useSearchPanel((state) => state.entry)
  const wip = step.status === 'wip'
  const tick = useTicker(wip && step.queries.length > 1, 2000)
  const count = step.results.length
  const clickable = !wip && count > 0
  const panelEntry = `${message.id}-search-${step.key}`
  const failed = step.status === 'failed'
  const interrupted = failed && !streaming && message.status === 'stopped'

  let body: ReactNode
  if (wip) {
    body =
      step.queries.length > 0 ? (
        <>
          <span className={styles.prefix}>{t('toolSearchIntro')}</span>
          <span className={styles.query} key={tick}>
            {step.queries[tick % step.queries.length]}
          </span>
        </>
      ) : (
        <span>{t(isImageSearchKind(step.kind) ? 'imageSearching' : 'messageSearching')}</span>
      )
  } else if (interrupted) {
    body = <span>{t('searchStopped')}</span>
  } else if (failed) {
    body = <span>{t('toolSearchFail')}</span>
  } else if (count === 0) {
    body = (
      <span>{t(isDeepSearchKind(step.kind) ? 'toolSearchNoResult' : 'messageSearchNoResult')}</span>
    )
  } else {
    const text = t(
      isDeepSearchKind(step.kind)
        ? count === 1
          ? 'toolSearch1Result'
          : 'toolSearchResults'
        : count === 1
          ? 'messageSearchResult'
          : 'messageSearchResults',
      { count }
    )
    body = (
      <>
        <span className={styles.summary}>{text}</span>
        <SiteThumbnails sources={step.results} />
      </>
    )
  }
  return (
    <div
      className={clsx(
        styles.row,
        !isLast && styles.withLine,
        clickable && styles.clickable,
        entry === panelEntry && styles.active
      )}
      onClick={clickable ? () => toggleSearchPanel(panelEntry, step.results) : undefined}
    >
      <span className={styles.rowIcon}>
        {failed ? <IconSearchWarningOutline16 /> : <IconSearchOutline16 />}
      </span>
      {body}
    </div>
  )
}

/** 工具行外壳：左侧图标，右侧可换行的内容 */
const ToolRow = ({
  icon,
  children,
  isLast,
}: {
  icon: ReactNode
  children: ReactNode
  isLast: boolean
}) => (
  <div className={clsx(styles.tool, !isLast && styles.withLine)}>
    <span className={clsx(styles.rowIcon, styles.toolIcon)}>{icon}</span>
    <div className={styles.toolBody}>{children}</div>
  </div>
)

const PageLink = ({ page, failedTip }: { page: PageItem; failedTip?: string }) => (
  <span
    className={clsx(
      styles.page,
      page.status === 'failed' || !page.url ? styles.pageFailed : styles.pageDone
    )}
  >
    {page.status === 'failed' ? (
      <Tooltip content={failedTip}>
        <span className={styles.pageText}>{page.title}</span>
      </Tooltip>
    ) : (
      <a className={styles.pageText} href={page.url} target="_blank" rel="noreferrer">
        {page.title}
      </a>
    )}
    <span className={styles.pageIcon}>
      <IconRightUpOutline14 />
    </span>
  </span>
)

/** 边想边搜打开的网页：「浏览 N 个页面」+ 最多 5 个页面 */
const OpenRow = ({
  step,
  sources,
  isLast,
}: {
  step: OpenStep
  sources: Source[]
  isLast: boolean
}) => {
  const t = useTranslate()
  const allFailed = step.pages.every((page) => page.status === 'failed')
  const count = step.pages.length
  const intro = t(count === 1 ? 'toolOpenOneIntro' : 'toolOpensIntro', { count })
  const panelEntry = `open-${step.pages[0]?.id}`
  return (
    <ToolRow
      icon={allFailed ? <IconBrowseWarningOutline16 /> : <IconBrowseOutline16 />}
      isLast={isLast}
    >
      {allFailed ? (
        t('toolOpenFail')
      ) : (
        <>
          <span className={styles.intro}>{intro}</span>
          {step.pages.slice(0, 5).map((page) => (
            <PageLink key={page.id} page={page} failedTip={t('toolOpenFailTooltip')} />
          ))}
          {count > 5 ? (
            <span
              className={styles.chip}
              onClick={() =>
                toggleSearchPanel(
                  panelEntry,
                  sources.filter((source) => step.pages.some((page) => page.url === source.url))
                )
              }
            >
              {t('toolOpenViewAll')}
            </span>
          ) : null}
        </>
      )}
    </ToolRow>
  )
}

/** 边想边搜的页内查找：「查找关键词」+ 关键词标签 */
const FindRow = ({ step, isLast }: { step: FindStep; isLast: boolean }) => {
  const t = useTranslate()
  const allFailed = step.patterns.every((item) => item.status === 'failed')
  return (
    <ToolRow
      icon={allFailed ? <IconBrowseWarningOutline16 /> : <IconBrowseOutline16 />}
      isLast={isLast}
    >
      {allFailed ? (
        t('toolFindFail')
      ) : (
        <>
          <span className={styles.intro}>{t('toolFindIntro')}</span>
          {step.patterns.map((item) => (
            <Tooltip
              key={item.id}
              content={item.status === 'failed' ? t('toolFindFailTooltip') : null}
            >
              <span className={clsx(styles.chip, item.status === 'failed' && styles.chipFailed)}>
                {item.status === 'wip' ? null : (
                  <span className={styles.chipIcon}>
                    {item.status === 'failed' ? <IconCloseFill14 /> : <IconCheckedOutline14 />}
                  </span>
                )}
                <span className={styles.chipText}>{item.pattern}</span>
              </span>
            </Tooltip>
          ))}
        </>
      )}
    </ToolRow>
  )
}

/** 阅读用户消息中的链接：视图只保留仍在读取的链接。 */
const ReadLinkRow = ({ step, isLast }: { step: ReadLinkStep; isLast: boolean }) => {
  const t = useTranslate()
  return (
    <ToolRow icon={<IconLinkOutline16 />} isLast={isLast}>
      <span className={clsx(styles.intro, styles.shimmer)}>{t('readingLink')}</span>
      {step.links.map((link) => (
        <PageLink key={link.id} page={link} />
      ))}
    </ToolRow>
  )
}
