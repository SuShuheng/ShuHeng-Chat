import type { MessageStreamEvent, MessageUsage } from '../api/types.js'
import type { AssistantMessage, Message } from './types.js'

export type ReplyPerformance = {
  /** Client time from dispatching the model request to receiving its first generated content. */
  firstTokenMs?: number
  /** Client-observed estimate for visible output, not server-side engine throughput. */
  decodeTokensPerSecond?: number
  /** Unrounded inputs used to merge measured continuations without giving short chunks equal weight. */
  decodeTokens?: number
  decodeDurationMs?: number
}

const bounded = (value: unknown, max: number, min = 0): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined
const tokenCount = (value: unknown) => {
  const valid = bounded(value, 10_000_000)
  return valid !== undefined && Number.isSafeInteger(valid) ? valid : undefined
}
export const validateReplyPerformance = (value: unknown): ReplyPerformance | undefined => {
  if (!value || typeof value !== 'object') return
  const raw = value as Record<string, unknown>
  const firstTokenMs = bounded(raw.firstTokenMs, 86_400_000)
  const decodeDurationMs = bounded(raw.decodeDurationMs, 86_400_000, 1)
  const decodeTokens = tokenCount(raw.decodeTokens)
  const reported = bounded(raw.decodeTokensPerSecond, 10_000_000, Number.EPSILON)
  // Prefer the duration/count pair if available. An imported number cannot contradict its raw inputs.
  const decodeTokensPerSecond = decodeDurationMs !== undefined && decodeTokens
    ? bounded(decodeTokens * 1000 / decodeDurationMs, 10_000_000, Number.EPSILON) : reported
  if (firstTokenMs === undefined && decodeTokensPerSecond === undefined) return
  return {
    ...(firstTokenMs === undefined ? {} : {firstTokenMs}),
    ...(decodeTokensPerSecond === undefined ? {} : {decodeTokensPerSecond}),
    ...(decodeTokensPerSecond !== undefined && decodeDurationMs !== undefined && decodeTokens
      ? { decodeDurationMs, decodeTokens } : {}),
  }
}

const visible = (text: string) => /[^\s\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/u.test(text)
export const replyEventText = (reply: AssistantMessage, event: MessageStreamEvent, indexes: Map<number,number>) => {
  if (event.type === 'content_block_start' && event.content_block.type === 'text') return event.content_block.text
  if (event.type === 'content_block_delta' && (event.delta.type === 'text_delta' || event.delta.type === 'text_replace')) {
    const i = indexes.get(event.index)
    if (i !== undefined && reply.blocks[i]?.type === 'text' && !reply.blocks[i]?.isTemplate) return event.delta.text
  }
  return undefined
}

const visibleTokenCount = (usage: MessageUsage | undefined, reasoningPossible: boolean) => {
  if (!usage) return
  const details = usage as MessageUsage & {
    billing_reasoning_tokens?: number
    billing_non_text_output_tokens?: number
    billing_standard_text?: boolean
    output_tokens_details?: { reasoning_tokens?: number; thinking_tokens?: number; safety_tokens?: number; audio_tokens?: number }
  }
  const total = tokenCount(details.output_tokens)
  const knownReasoning = details.billing_reasoning_tokens ?? details.output_tokens_details?.reasoning_tokens ?? details.output_tokens_details?.thinking_tokens
  const knownNonText = details.billing_non_text_output_tokens ?? details.output_tokens_details?.safety_tokens
  const reasoning = knownReasoning === undefined ? (reasoningPossible ? undefined : 0) : tokenCount(knownReasoning)
  const nonText = knownNonText === undefined ? 0 : tokenCount(knownNonText)
  if (total === undefined || reasoning === undefined || nonText === undefined || reasoning + nonText >= total ||
      details.billing_standard_text === false || (details.output_tokens_details?.audio_tokens ?? 0) > 0) return
  return total - reasoning - nonText
}

export const createReplyPerformance = (startedAt: number | undefined, previous?: ReplyPerformance, hadEarlierText = false) => {
  let firstTextTime: number | undefined
  let lastTextTime: number | undefined
  let customToolSeen = false
  let thinkingSeen = false
  let firstTokenMs = previous?.firstTokenMs
  return {
    event(event: MessageStreamEvent, text: string | undefined, at: number) {
      if (event.type === 'content_block_start') {
        const type = event.content_block.type
        customToolSeen ||= type === 'tool_use' || type === 'server_tool_use' || type === 'web_search_tool_result' || type === 'web_fetch_tool_result'
        thinkingSeen ||= type === 'thinking'
      }
      const start = event.type === 'content_block_start' ? event.content_block : undefined
      const delta = event.type === 'content_block_delta' ? event.delta : undefined
      const toolInput = start?.type === 'tool_use' || start?.type === 'server_tool_use' ? start.input : undefined
      customToolSeen ||= event.type === 'tool_stream_progress'
      thinkingSeen ||= event.type === 'response_summary'
      const token = Boolean((event.type === 'response_summary' && event.summary) || (event.type === 'tool_stream_progress' && event.hasToken) || text?.length || (start?.type === 'thinking' && start.thinking.length) ||
        (delta?.type === 'thinking_delta' && delta.thinking.length) ||
        (delta?.type === 'input_json_delta' && delta.partial_json.length) ||
        (toolInput && typeof toolInput === 'object' && Object.keys(toolInput).length))
      if (token && !hadEarlierText && firstTokenMs === undefined && startedAt !== undefined) {
        firstTokenMs = bounded(at - startedAt, 86_400_000)
      }
      if (text !== undefined && (visible(text) || (firstTextTime !== undefined && text.length))) {
        firstTextTime ??= at
        lastTextTime = at
      }
    },
    firstToken: () => firstTokenMs,
    finish(usage: MessageUsage | undefined, reasoningPossible: boolean, complete: boolean, refused = false) {
      if (refused) return previous
      const interval = firstTextTime !== undefined && lastTextTime !== undefined ? lastTextTime-firstTextTime : 0
      const measured = complete && !customToolSeen && interval >= 1 ? visibleTokenCount(usage,reasoningPossible || thinkingSeen) : undefined
      if (!measured) return validateReplyPerformance({ ...previous, firstTokenMs })
      const validPrior = previous?.decodeTokens && previous.decodeDurationMs
      const decodeTokens = measured + (validPrior ? previous.decodeTokens! : 0)
      const decodeDurationMs = interval + (validPrior ? previous.decodeDurationMs! : 0)
      return validateReplyPerformance({ firstTokenMs, decodeTokens, decodeDurationMs })
    },
  }
}

export const averageReplyPerformance = (messages: readonly Message[]) => {
  let firstTotal=0, decodeTotal=0, firstTextSamples=0, decodeSamples=0
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    const metric=validateReplyPerformance(message.performance)
    if (metric?.firstTokenMs !== undefined) {
      firstTotal+=metric.firstTokenMs
      firstTextSamples++
    }
    if (metric?.decodeTokensPerSecond !== undefined) {
      decodeTotal+=metric.decodeTokensPerSecond
      decodeSamples++
    }
  }
  return { firstTokenMs:firstTextSamples?firstTotal/firstTextSamples:undefined,
    decodeTokensPerSecond:decodeSamples?decodeTotal/decodeSamples:undefined,firstTextSamples,decodeSamples }
}
