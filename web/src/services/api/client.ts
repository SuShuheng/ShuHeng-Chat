import { translate, type TranslationMessage } from '../../i18n/index.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'
import { appendSearchEvidence, compatibleBody, compatibleEvents } from './compatible.js'
import { isNative, markTitleTerminal, nativeFetch, recoverNativeResponse, useNativeProvider, type NativeSearchGateway, type NativeTarget } from './nativeBridge.js'
import { normalizeBillingUsage } from '../chat/billingUsage.js'
import { readMessageEvent } from './parseEvent.js'
import { readServerSentEvents } from './sse.js'
import type {
  ApiErrorBody,
  CreateMessageRequest,
  FileObject,
  FilePurpose,
  MessageStreamEvent,
  WebSearchResult,
} from './types.js'

/** 构建期 API 地址，默认 https://api.deepseek.com；本地开发支持开发服务器代理 */
export const API_ORIGIN = __API_ORIGIN__
/** Anthropic 兼容接口的前缀 */
const ANTHROPIC_BASE_URL = `${API_ORIGIN}/anthropic/v1`
/** 引用 Files API 上传的图片、调用 Anthropic 兼容 Files API 时必须携带 */
const FILES_BETA = 'files-api-2025-04-14'

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 message_stop 之前结束 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status)
}

export const request = async (url: string, init: RequestInit, purpose?: 'deepSeekSearch' | 'magpieSearch' | 'turnTitle', target?: NativeTarget | NativeSearchGateway, durableId?:string): Promise<Response> => {
  let response: Response
  try {
    response = await (isNative ? nativeFetch(url, init, purpose, target, durableId) : fetch(url, init))
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

const anthropicHeaders = (apiKey: string, beta: boolean): Record<string, string> => ({
  // DeepSeek 兼容接口的鉴权方式，也可使用 Authorization: Bearer。
  'x-api-key': apiKey,
  // Files API 和通过 file_id 引用图片时必传；纯文本聊天无需携带。
  ...(beta ? { 'anthropic-beta': FILES_BETA } : {}),
})

/** 用 GET /models 校验 API Key（不产生费用） */
export const verifyApiKey = async (apiKey: string, signal?: AbortSignal): Promise<void> => {
  await request(`${API_ORIGIN}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
}

/**
 * POST /anthropic/v1/files 上传附件（不设过期时间，会话里的历史附件一直可用）。
 * purpose 为 null 时不传该字段（图片）；purpose 必须排在 file 之前。
 */
export const uploadFile = async (
  apiKey: string,
  file: File,
  purpose: FilePurpose | null,
  signal?: AbortSignal
): Promise<FileObject> => {
  const form = new FormData()
  if (purpose) {
    form.append('purpose', purpose)
  }
  form.append('file', purpose === null ? await resizeUploadImage(file, signal) : file)
  const response = await request(`${ANTHROPIC_BASE_URL}/files`, {
    method: 'POST',
    headers: anthropicHeaders(apiKey, true),
    body: form,
    signal,
  })
  return (await response.json()) as FileObject
}

/** DELETE /anthropic/v1/files/{file_id} */
export const deleteFile = async (apiKey: string, fileId: string): Promise<void> => {
  await request(`${ANTHROPIC_BASE_URL}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: anthropicHeaders(apiKey, true),
  })
}

const hasFile = (body: CreateMessageRequest) =>
  body.messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some((block) => (block.type === 'image' || block.type === 'document') && block.source.type === 'file')
  )

/**
 * POST /anthropic/v1/messages（stream: true），逐个产出流式事件，收到 message_stop 时结束。
 * ping、保活注释与无法解析的内容不产出；中止请求时抛出 signal 的 AbortError。
 */
export async function* streamMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  searchSources?: WebSearchResult[],
  selection?: { target: NativeTarget; kind: 'official' | 'magpie' | 'custom'; effort?: string; thinkingAdaptive?: boolean; offWireEffort?: 'off' | 'none' | 'disabled' },
  durableId?:string,
  purpose?:'turnTitle'
): AsyncGenerator<MessageStreamEvent> {
  const provider = useNativeProvider.getState().status
  const custom = selection
    ? (selection.kind !== 'official' ? { format: selection.target.format, model: selection.target.modelId } : null)
    : provider?.mode === 'custom' ? provider : null
  const response = await request(`${ANTHROPIC_BASE_URL}/messages`, {
    method: 'POST',
    headers: {
      ...anthropicHeaders(apiKey, hasFile(body)),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(custom ? compatibleBody(custom.format, body, searchSources, selection?.effort, Boolean(selection) && purpose !== 'turnTitle', selection?.thinkingAdaptive, selection?.offWireEffort, purpose==='turnTitle') : { ...appendSearchEvidence(body, searchSources), stream: true }),
    signal,
  }, purpose, selection?.target, durableId)
  yield* readStreamEvents(response, signal, custom?.format ?? 'messages', custom?.model ?? body.model, purpose==='turnTitle',selection?.kind==='magpie')
}

export async function* recoverChatStream(id:string, signal:AbortSignal, format:NativeTarget['format'], model:string, magpieRelay=false) {
  const response=await recoverNativeResponse(id,signal)
  if(!response.ok)throw await readErrorResponse(response)
  yield* readStreamEvents(response,signal,format,model,false,magpieRelay)
}

async function* readStreamEvents(response:Response,signal:AbortSignal,format:NativeTarget['format'],model:string,title=false,magpieRelay=false):AsyncGenerator<MessageStreamEvent> {
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }
  if (format !== 'messages') {
    for await (const event of compatibleEvents(format, response.body, signal, model, magpieRelay)) {
      if(title&&event.type==='message_stop')markTitleTerminal(response)
      yield event
      if (event.type === 'message_stop') return
    }
    throw new ApiError('interrupted', '')
  }
  let messageUsage: Record<string, unknown> = {}
  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    let payload: unknown
    try {
      payload = JSON.parse(data)
    } catch {
      if (eventName !== 'error') {
        continue
      }
    }
    if (isErrorBody(payload)) {
      throw new ApiError('stream', payload.error.message)
    }
    if (eventName === 'error') {
      throw new ApiError('stream', data)
    }
    const event = readMessageEvent(payload)
    if (payload && typeof payload === 'object' && 'type' in payload) {
      if (payload.type === 'message_start' && 'message' in payload && payload.message && typeof payload.message === 'object'
          && 'usage' in payload.message && payload.message.usage && typeof payload.message.usage === 'object') {
        messageUsage = { ...payload.message.usage }
      } else if (payload.type === 'message_delta' && 'usage' in payload && payload.usage && typeof payload.usage === 'object') {
        messageUsage = { ...messageUsage, ...payload.usage }
        const usage = normalizeBillingUsage('messages', messageUsage)
        if (event?.type === 'message_delta' && usage) event.usage = usage
      }
    }
    if (!event) {
      continue
    }
    if(title&&event.type==='message_stop')markTitleTerminal(response)
    yield event
    if (event.type === 'message_stop') {
      return
    }
  }
  // 服务端没有提供错误内容时保持为空，不推测断流原因。
  throw new ApiError('interrupted', '')
}
