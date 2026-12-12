import { memo, useMemo, useRef, type ReactNode } from 'react'
import type { Source } from '../../services/chat/view.js'
import { toMdAst } from '../../services/markdown/parse.js'
import { useScrollToBottom } from '../messages/scrollContext.js'
import { MarkdownAstRenderer } from './MarkdownAstRenderer.js'
import { useThrottleMarkdownRender } from './useThrottleMarkdownRender.js'
import './markdown.css'
import './highlight.css'

/**
 * 渲染链路：节流 → 解析 AST → 渲染。
 * 传入 sources 时把正文里的 [citation:N] 渲染为角标。
 */
export const Markdown = memo(function Markdown({
  content,
  loading,
  cacheKey,
  className,
  disableLink,
  allowCodePreview = !disableLink,
  sources,
  slots,
}: {
  content: string
  loading: boolean
  cacheKey: string
  className?: string
  disableLink: boolean
  allowCodePreview?: boolean
  sources?: Source[]
  slots?: Readonly<Record<string,ReactNode>>
}) {
  const seen = useRef({key:cacheKey,streaming:false})
  if(seen.current.key!==cacheKey)seen.current={key:cacheKey,streaming:false}
  if(loading)seen.current.streaming=true
  const scrollToBottom = useScrollToBottom()
  const throttledMarkdown = useThrottleMarkdownRender(content, loading)
  const ast = useMemo(
    () => (throttledMarkdown ? toMdAst(throttledMarkdown, { sources, disableLink }) : null),
    [throttledMarkdown, sources, disableLink]
  )
  return ast ? (
    <MarkdownAstRenderer
      key={cacheKey}
      className={className}
      ast={ast}
      slots={slots}
      loading={loading}
      artifactSource={allowCodePreview?throttledMarkdown:null}
      live={seen.current.streaming}
      onUpdate={scrollToBottom}
    />
  ) : null
})
