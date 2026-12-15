import {canonicalAgentTool} from '../api/appToolLimits.js'
import type { ClientFunctionTool, MessageStreamEvent } from '../api/types.js'
import { MAX_APP_TOOL_CALLS, MAX_TURN_IMAGE_CANDIDATES as MAX_CANDIDATES } from '../api/appToolLimits.js'

import { decodeDeliveryRefs, maxToolArgumentLength, MAX_EXPLICIT_DELIVERIES, type DeliveryRef } from './renderArtifacts.js'

export const SELECT_IMAGES_TOOL_NAME = 'shuheng_select_images'

export const SELECT_IMAGES_TOOL: ClientFunctionTool = {
  name: SELECT_IMAGES_TOOL_NAME,
  description: 'Finish the turn by selecting an ordered list of visuals at the end of the answer. items supports individual image, image_group (stacked), or render (existing HTML/SVG card) objects. Image IDs are 1-based final delivery IDs from this turn, NOT global edit-source IDs. Render IDs come from the current artifact catalog or a successful render tool call. Exclude rejected drafts. The legacy ids field is also accepted for image-only replies. Provide either items or ids, optionally include final prose in the user’s language. Do not claim to have seen pixels that were not shown. This is a terminal tool; call alone.',
  input_schema: {type:'object',additionalProperties:false,properties:{
    ids:{type:'array',minItems:1,maxItems:MAX_CANDIDATES,items:{type:'integer',minimum:1,maximum:MAX_CANDIDATES}},
    items:{type:'array',minItems:1,maxItems:MAX_EXPLICIT_DELIVERIES,items:{anyOf:[
      {type:'object',additionalProperties:false,required:['kind','id'],properties:{kind:{type:'string',enum:['image']},id:{type:'integer',minimum:1,maximum:MAX_CANDIDATES}}},
      {type:'object',additionalProperties:false,required:['kind','ids'],properties:{kind:{type:'string',enum:['image_group']},ids:{type:'array',minItems:1,maxItems:MAX_CANDIDATES,items:{type:'integer',minimum:1,maximum:MAX_CANDIDATES}}}},
      {type:'object',additionalProperties:false,required:['kind','id'],properties:{kind:{type:'string',enum:['render']},id:{type:'string',pattern:'^render_[a-f0-9]{32}$'}}},
    ]}},
    answer:{type:'string',maxLength:12000},
  }},
}

export type CapturedSelection = {indices:number[];answer?:string;items?:DeliveryRef[]}

export const parseImageSelection = (input:unknown, candidateCount:number, renders:ReadonlyMap<string,unknown>=new Map()):CapturedSelection|undefined => {
  if (!input || typeof input!=='object' || Array.isArray(input)) return
  const raw=input as {ids?:unknown;items?:unknown;answer?:unknown}
  if (Object.keys(input).some(key=>key!=='ids' && key!=='items' && key!=='answer')) return
  if (raw.answer!==undefined && (typeof raw.answer!=='string' || raw.answer.length>12000)) return
  const answer=typeof raw.answer==='string' ? raw.answer.trim() : ''
  if (raw.items!==undefined) {
    if(raw.ids!==undefined || !Array.isArray(raw.items) || raw.items.length>MAX_EXPLICIT_DELIVERIES)return
    const items=decodeDeliveryRefs(raw.items,Math.min(candidateCount,MAX_CANDIDATES),renders)
    if(!items?.length)return
    const indices=items.flatMap(item=>item.kind==='image'?[item.id-1]:item.kind==='image_group'?item.ids.map(id=>id-1):[])
    return {indices,items,...(answer&&{answer})}
  }
  if (!Array.isArray(raw.ids) || raw.ids.length<1 || raw.ids.length>Math.min(candidateCount,MAX_CANDIDATES) ||
      !raw.ids.every(id=>Number.isInteger(id) && id>=1 && id<=Math.min(candidateCount,MAX_CANDIDATES)) ||
      new Set(raw.ids).size!==raw.ids.length) return
  const ids=raw.ids as number[]
  // Legacy ids are still explicit selection, not a fallback that can reveal
  // new cards the model deliberately omitted. Edits are appended separately.
  const items:DeliveryRef[]=ids.length===1?[{kind:'image',id:ids[0]!}]:[{kind:'image_group',ids}]
  return {indices:ids.map(id=>id-1),items,...(answer&&{answer})}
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

export type CapturedTool = { name:string; input:unknown; json:string; complete:boolean; slot?:number; id?:string; wireName?:string; conflicted?:true }
export const captureAppTool = (calls:Map<number,CapturedTool>,event:MessageStreamEvent,agent=false) => {
  if (event.type==='content_block_start' && event.content_block.type==='tool_use' && (calls.has(event.index)||calls.size<MAX_APP_TOOL_CALLS)) {
    const old=calls.get(event.index)
    const {name:wireName,id,input}=event.content_block
    const name=agent?canonicalAgentTool(wireName):wireName
    if(old){
      if(name!==old.name||id!==old.id||wireName!==(old.wireName??old.name))old.conflicted=true
    } else calls.set(event.index,{name,id,input,...(agent&&{wireName}),json:'',complete:false,slot:event.clientToolSlot??event.index})
  }
  if (event.type==='content_block_delta' && event.delta.type==='input_json_delta') {
    const call=calls.get(event.index)
    if (call) call.json=(call.json+event.delta.partial_json).slice(0,maxToolArgumentLength(call.name)+1)
  }
  if (event.type==='content_block_stop') {
    const call=calls.get(event.index)
    if (call) call.complete=true
  }
}
// Verify both the provider's streamed JSON and its atomic object form. Do not
// stringify a caller-controlled object: deep, cyclic or accessor-backed data
// must be rejected before validation/dispatch can recurse into it.
function boundedJSON(input:unknown,limit:number):boolean {
  const stack:Array<{value:unknown;depth:number}>=[{value:input,depth:0}]
  const seen=new WeakSet<object>()
  let remaining=limit, nodes=0
  while(stack.length){
    const {value,depth}=stack.pop()!
    if(++nodes>8192 || depth>32)return false
    if(value===null)remaining-=4
    else if(typeof value==='number'&&Number.isFinite(value))remaining-=JSON.stringify(value).length
    else if(typeof value==='boolean')remaining-=value?4:5
    else if(typeof value==='string'){
      if(value.length>remaining)return false
      remaining-=JSON.stringify(value).length
    }else if(value&&typeof value==='object'){
      if(seen.has(value))return false
      seen.add(value)
      const list=Array.isArray(value)
      if(!list && Object.getPrototypeOf(value)!==Object.prototype && Object.getPrototypeOf(value)!==null)return false
      const keys=Object.keys(value)
      if(keys.length+nodes+stack.length>8192 || (list&&keys.length!==value.length))return false
      remaining-=2+Math.max(0,keys.length-1)
      for(let index=0;index<keys.length;index++){
        const key=keys[index]!
        if(list){if(key!==String(index))return false}
        else {
          if(key.length>remaining)return false
          remaining-=JSON.stringify(key).length+1
        }
        const descriptor=Object.getOwnPropertyDescriptor(value,key)
        if(!descriptor || !('value' in descriptor))return false
        stack.push({value:descriptor.value,depth:depth+1})
      }
    }else return false
    if(remaining<0)return false
  }
  return true
}
export const completeToolInput = (call: CapturedTool|undefined):unknown => {
  if(!call?.complete||call.conflicted)return
  const limit=maxToolArgumentLength(call.name)
  if(call.json.length>limit)return
  try {
    const value:unknown=call.json ? JSON.parse(call.json) : call.input
    return boundedJSON(value,limit) ? value : undefined
  } catch {return undefined}
}

export const getFinalImageCall = (calls:Map<number,CapturedTool>,candidateCount:number,renders?:ReadonlyMap<string,unknown>):CapturedSelection|undefined => {
  // Selection is terminal. Mixed parallel requests are ambiguous and must not
  // silently display the wrong set or consume another image/search operation.
  if (calls.size!==1) return
  const only=calls.values().next().value
  return only?.name===SELECT_IMAGES_TOOL_NAME ? parseImageSelection(completeToolInput(only),candidateCount,renders) : undefined
}
