import { ApiError, API_ORIGIN, request } from './client.js'
import type { NativeTarget } from './nativeBridge.js'
import { normalizeBillingUsage } from '../chat/billingUsage.js'
import type { WebSearchResult } from './types.js'

export const DEEPSEEK_SEARCH_MODEL = 'deepseek-flash'
export const object = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
export const clean = (value: unknown, limit: number) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, limit) : ''
export const resultURL = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 2048) return undefined
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* invalid external URL */ }
  return undefined
}
export const extractSearchEvidence = (value: unknown) => {
  const response = object(value)
  const failed = response?.type === 'error' || response?.error !== undefined
  const refused = response?.stop_reason === 'refusal'
  const content = !failed && !refused && Array.isArray(response?.content) ? response.content : []
  const links = new Map<string, WebSearchResult>()
  const queries = new Set<string>()
  for (const block of content) {
    const called = object(block)
    const input = object(called?.input)
    if (called?.type !== 'server_tool_use' || called.name !== 'deepseek_web_search' ||
        input?.action !== 'search' || !Array.isArray(input.queries)) continue
    for (const raw of input.queries.slice(0,8)) {
      const query = clean(raw, 200)
      if (query && queries.size < 8) queries.add(query)
    }
  }
  for (const block of content) {
    const result = object(block)
    if (result?.type !== 'web_search_tool_result' || !Array.isArray(result.content)) continue
    for (const item of result.content) {
      const source = object(item)
      const url = resultURL(source?.url)
      if (!source || source.type !== 'web_search_result' || !url || links.has(url)) continue
      links.set(url, {
        type:'web_search_result', url, title:clean(source.title, 200) || new URL(url).hostname,
        snippet:clean(source.snippet, 700), site_name:clean(source.site_name, 80) || null,
        site_icon:null, encrypted_content:'', page_age:clean(source.page_age, 32) || null,
      })
      if (links.size >= 8) break
    }
    if (links.size >= 8) break
  }
  return { provider:'deepseek' as const, sources: [...links.values()], queries: [...queries], failed, usage: normalizeBillingUsage('messages', response?.usage),
    model: clean(response?.model, 128) || DEEPSEEK_SEARCH_MODEL }
}

export const searchWithDeepSeek = async (question: string, signal: AbortSignal, target?: NativeTarget) => {
  if (!question.trim()) throw new ApiError('protocol', { key: 'deepSeekSearchEmpty' })
  try {
    const response = await request(API_ORIGIN + '/anthropic/v1/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: Array.from(question.trim()).slice(0, 5000).join('') }), signal,
    }, 'deepSeekSearch', target)
    return extractSearchEvidence(await response.json())
  } catch (error) {
    if (signal.aborted) throw error
    throw new ApiError('network', { key: 'deepSeekSearchFailed' }, error instanceof ApiError ? error.status : undefined)
  }
}
