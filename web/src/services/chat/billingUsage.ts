import type { MessageUsage } from '../api/types.js'

export type BillingUsage = MessageUsage & {
  billing_cache_split_known?: boolean
  billing_cache_write_5m?: number
  billing_cache_write_1h?: number
  billing_reasoning_tokens?: number
  billing_non_text_output_tokens?: number
  billing_service_tier?: string
  billing_standard_text?: boolean
}
type Row = Record<string, unknown>
const row = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
const count = (v: unknown): number | undefined => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000 ? v : undefined
const tier = (v: unknown): string | undefined => typeof v === 'string' && /^[a-z_-]{1,24}$/i.test(v) ? v : undefined

/** Usage must represent a final response, not a message_start or an interim reading. */
export const normalizeBillingUsage = (
  format: 'messages' | 'completions' | 'responses',
  value: unknown
): BillingUsage | undefined => {
  const u = row(value)
  if (format === 'messages') {
    const input = count(u.input_tokens), output = count(u.output_tokens)
    // Anthropic usage carries cache read/create fields separately. Explicit null on cache
    // fields means caching was unused; absence on intermediary streams may hide the split.
    const hit = count(u.cache_read_input_tokens) ?? (u.cache_read_input_tokens === null ? 0 : undefined)
    const write = count(u.cache_creation_input_tokens) ?? (u.cache_creation_input_tokens === null ? 0 : undefined)
    if (input === undefined || output === undefined) return
    const creation = row(u.cache_creation)
    const short = count(creation.ephemeral_5m_input_tokens), long = count(creation.ephemeral_1h_input_tokens)
    const ttl = short !== undefined && long !== undefined && short + long === write
    const details = row(u.output_tokens_details)
    const reason = count(details.reasoning_tokens) ?? count(details.thinking_tokens)
    const safety = count(details.safety_tokens)
    return { input_tokens: input, output_tokens: output, cache_read_input_tokens: hit ?? 0,
      cache_creation_input_tokens: write ?? 0, billing_cache_split_known: hit !== undefined && write !== undefined,
      ...(ttl && { billing_cache_write_5m: short, billing_cache_write_1h: long }),
      ...(reason !== undefined && reason <= output && { billing_reasoning_tokens: reason }),
      ...(safety !== undefined && safety <= output && { billing_non_text_output_tokens: safety }),
      ...(tier(u.service_tier) && { billing_service_tier: tier(u.service_tier) }) }
  }
  // OpenAI-format usage reports overall prompt/output, with detail fields as subsets.
  // Gemini's native API is also recognized if an intermediary returns its usageMetadata.
  const gemini = row(u.usageMetadata ?? value)
  if (count(gemini.promptTokenCount) !== undefined && count(gemini.candidatesTokenCount) !== undefined) {
    const input = count(gemini.promptTokenCount)!, candidate = count(gemini.candidatesTokenCount)!
    const reason = count(gemini.thoughtsTokenCount) ?? 0
    const output = candidate + reason
    const hit = count(gemini.cachedContentTokenCount)
    if ((hit ?? 0) > input || output > 10_000_000) return
    return { input_tokens: input - (hit ?? 0), output_tokens: output, cache_read_input_tokens: hit ?? 0,
      cache_creation_input_tokens: 0, billing_cache_split_known: hit !== undefined, billing_reasoning_tokens: reason }
  }
  const prompt = count(format === 'responses' ? u.input_tokens : u.prompt_tokens)
  const output = count(format === 'responses' ? u.output_tokens : u.completion_tokens)
  if (prompt === undefined || output === undefined) return
  const inputDetails = row(format === 'responses' ? u.input_tokens_details : u.prompt_tokens_details)
  const outputDetails = row(format === 'responses' ? u.output_tokens_details : u.completion_tokens_details)
  const cached = count(inputDetails.cached_tokens) ?? count(u.prompt_cache_hit_tokens)
  const write = count(inputDetails.cache_write_tokens) ?? 0
  const miss = count(u.prompt_cache_miss_tokens)
  if ((cached ?? 0) + write > prompt || (cached !== undefined && miss !== undefined && cached + miss + write !== prompt)) return
  const reasoning = count(outputDetails.reasoning_tokens)
  const nonText = (count(outputDetails.safety_tokens) ?? 0) + (count(outputDetails.rejected_prediction_tokens) ?? 0)
  const hasAudio = (count(inputDetails.audio_tokens) ?? 0) > 0 || (count(outputDetails.audio_tokens) ?? 0) > 0
  return { input_tokens: prompt - (cached ?? 0) - write, output_tokens: output,
    cache_read_input_tokens: cached ?? 0, cache_creation_input_tokens: write,
    billing_cache_split_known: cached !== undefined,
    ...(reasoning !== undefined && reasoning <= output && { billing_reasoning_tokens: reasoning }),
    ...(nonText > 0 && nonText <= output && { billing_non_text_output_tokens: nonText }),
    ...(tier(u.service_tier) && { billing_service_tier: tier(u.service_tier) }),
    ...(hasAudio && { billing_standard_text: false }) }
}
