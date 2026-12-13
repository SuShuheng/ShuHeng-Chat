import { isPublicGPTReasoningModel, latestRelaySummary } from '../api/responseSummary.js'
import type { AssistantMessage } from './types.js'

/** Older Magpie GPT turns stored the relay's public statuses as THINK.
 * Keep original records and image ordering intact, but use the correct
 * presentation for imported and already-local history. No other route is inferred. */
export function recoverLegacyMagpieSummary(message:AssistantMessage, binding?:{connectionId:string;modelId:string}):AssistantMessage {
  if(message.responses || binding?.connectionId!=='magpie' || !isPublicGPTReasoningModel(binding.modelId)) return message
  const latest=message.blocks.findLast(block=>block.type==='thinking'&&!!block.thinking.trim())
  if(latest?.type!=='thinking') return message
  return {...message,responses:true,responseSummary:latestRelaySummary(latest.thinking)}
}
