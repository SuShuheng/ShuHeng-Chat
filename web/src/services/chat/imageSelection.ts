import type { ClientFunctionTool, MessageStreamEvent } from '../api/types.js'
import { MAX_APP_TOOL_CALLS, MAX_TURN_IMAGE_CANDIDATES as MAX_CANDIDATES } from '../api/appToolLimits.js'

export const SELECT_IMAGES_TOOL_NAME = 'shuheng_select_images'

export const SELECT_IMAGES_TOOL: ClientFunctionTool = {
  name: SELECT_IMAGES_TOOL_NAME,
  description: 'Finish this turn by selecting the final candidate images the user should see. This tool is local; it does not generate another image. Keep the quantity the user explicitly requested when enough suitable images exist. Exclude rejected drafts and superseded edits. Use ONLY the 1-based IDs labeled “Image tool output” for this turn, in display order; these IDs are distinct from the global edit-source catalog. Optionally include the final answer in the user’s language. If no pixels are shown, do not claim visual inspection. This tool ends the turn; do not request it alongside another tool.',
  input_schema: {type:'object',additionalProperties:false,required:['ids'],properties:{
    ids:{type:'array',minItems:1,maxItems:MAX_CANDIDATES,items:{type:'integer',minimum:1,maximum:MAX_CANDIDATES}},
    answer:{type:'string',maxLength:12000},
  }},
}

export type CapturedSelection = {indices:number[];answer?:string}

export const parseImageSelection = (input:unknown, candidateCount:number):CapturedSelection|undefined => {
  if (candidateCount<2 || !input || typeof input!=='object' || Array.isArray(input)) return
  const raw=input as {ids?:unknown;answer?:unknown}
  if (Object.keys(input).some(key=>key!=='ids' && key!=='answer')) return
  if (!Array.isArray(raw.ids) || raw.ids.length<1 || raw.ids.length>Math.min(candidateCount,MAX_CANDIDATES) ||
      !raw.ids.every(id=>Number.isInteger(id) && id>=1 && id<=Math.min(candidateCount,MAX_CANDIDATES)) ||
      new Set(raw.ids).size!==raw.ids.length) return
  if (raw.answer!==undefined && (typeof raw.answer!=='string' || raw.answer.length>12000)) return
  const answer=typeof raw.answer==='string' ? raw.answer.trim() : ''
  return {indices:raw.ids.map(id=>id-1),...(answer&&{answer})}
}

export const latestBatchSelection = (batches:readonly {images:readonly unknown[]}[]):number[]|undefined => {
  let total=0
  let last:number[]|undefined
  for(const {images} of batches){
    if (images.length) last=Array.from({length:images.length},(_,i)=>total+i)
    total+=images.length
  }
  return last
}

export type CapturedTool = { name:string; input:unknown; json:string; complete:boolean }
export const captureAppTool = (calls:Map<number,CapturedTool>,event:MessageStreamEvent) => {
  if (event.type==='content_block_start' && event.content_block.type==='tool_use' && (calls.has(event.index)||calls.size<MAX_APP_TOOL_CALLS)) {
    calls.set(event.index,{name:event.content_block.name,input:event.content_block.input,json:'',complete:false})
  }
  if (event.type==='content_block_delta' && event.delta.type==='input_json_delta') {
    const call=calls.get(event.index)
    if (call) call.json=(call.json+event.delta.partial_json).slice(0,16001)
  }
  if (event.type==='content_block_stop') {
    const call=calls.get(event.index)
    if (call) call.complete=true
  }
}
export const completeToolInput = (call: CapturedTool|undefined):unknown => {
  if (!call?.complete || call.json.length>16000) return undefined
  try { return call.json ? JSON.parse(call.json) : call.input }
  catch { return undefined }
}

export const getFinalImageCall = (calls:Map<number,CapturedTool>,candidateCount:number):CapturedSelection|undefined => {
  // Selection is terminal. Mixed parallel requests are ambiguous and must not
  // silently display the wrong set or consume another image/search operation.
  if (calls.size!==1) return
  const only=calls.values().next().value
  return only?.name===SELECT_IMAGES_TOOL_NAME ? parseImageSelection(completeToolInput(only),candidateCount) : undefined
}
