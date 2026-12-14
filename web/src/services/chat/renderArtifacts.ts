import { MAX_APP_TOOL_CALLS, MAX_TURN_IMAGE_CANDIDATES } from '../api/appToolLimits.js'
import type { ClientFunctionTool } from '../api/types.js'

export const MAX_ARTIFACT_SOURCE_BYTES = 192 * 1024
const MAX_ARTIFACT_SOURCE_UNITS = MAX_ARTIFACT_SOURCE_BYTES
const DEFAULT_TOOL_ARGUMENT_LIMIT = 16000
// JSON may encode a UTF-16 code unit as six octets. The source is bounded again after parsing.
const LARGE_TOOL_ARGUMENT_LIMIT = MAX_ARTIFACT_SOURCE_UNITS * 6 + 2048
export const CREATE_RENDER_TOOL = 'shuheng_create_render'
export const UPDATE_RENDER_TOOL = 'shuheng_update_render'
export const READ_RENDER_TOOL = 'shuheng_read_render'
export const CHECK_RENDER_TOOL = 'shuheng_check_render'
export const isRenderTool = (name: string) =>
  name === CREATE_RENDER_TOOL || name === UPDATE_RENDER_TOOL ||
  name === READ_RENDER_TOOL || name === CHECK_RENDER_TOOL
export const maxToolArgumentLength = (name: string) =>
  name === CREATE_RENDER_TOOL || name === UPDATE_RENDER_TOOL || name === CHECK_RENDER_TOOL
    ? LARGE_TOOL_ARGUMENT_LIMIT : name==='shuheng_select_images' ? 30000 : DEFAULT_TOOL_ARGUMENT_LIMIT

/** Deliberately narrow overrides: ambiguous prompts still leave the choice to the model. */
export const explicitlyRequestsSourceOnly = (text:string) => /(?:^\s*|[。！!；;\n]\s*)(?:只(?:要|给(?:我)?|提供|显示|展示|输出)(?:一份)?(?:源代?码|代码)|不要(?:预览|渲染)|(?:give me\s+)?(?:the\s+)?(?:source\s+)?code\s+only\b|no\s+(?:preview|rendering)\b|do not\s+(?:render|preview)\b)/iu.test(text)

/** Keep the image narration fast path only when no render work is indicated. */
export const hasRenderDeliverableHint = (text:string) =>
  !explicitlyRequestsSourceOnly(text) &&
  /(?:网页|網頁|网站|網站|渲染卡片|应用界面|應用介面|交互(?:式)?界面|互动页面|互動頁面|可视化|視覺化|可視化|\b(?:html|svg|webpage|web\s+page|website|render\s+card|interactive\s+(?:page|prototype|chart))\b)/iu.test(text)

export type RenderKind = 'html' | 'svg'
export type RenderRevision = { id:string; revision:number; kind:RenderKind; source:string; title?:string }
export type DeliveryRef =
  | { kind:'image'; id:number }
  | { kind:'image_group'; ids:number[] }
  | { kind:'render'; id:string }
export type RenderTrace = { name:string; order:number; input:string; output:string; state:'done'|'failed' }
export type RenderMessage = {
  role:string; id?:string; stopReason?:string; artifactTools?:true; renderRevisions?:RenderRevision[]; deliveryRefs?:DeliveryRef[];
}

const idPattern = /^render_[a-f0-9]{32}$/
export const isRenderId = (id: unknown): id is string => typeof id === 'string' && idPattern.test(id)
export const isRenderKind = (kind: unknown): kind is RenderKind => kind === 'html' || kind === 'svg'
export const isRenderSource = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ARTIFACT_SOURCE_UNITS &&
  new TextEncoder().encode(value).length <= MAX_ARTIFACT_SOURCE_BYTES && /\S/u.test(value)
const MAX_REVISIONS_PER_REPLY = MAX_APP_TOOL_CALLS
const MAX_REVISION_BYTES_PER_REPLY = 2 * 1024 * 1024
export const MAX_EXPLICIT_DELIVERIES = 150
const MAX_SAVED_DELIVERIES = MAX_EXPLICIT_DELIVERIES + MAX_REVISIONS_PER_REPLY
const MAX_REVISION = 100_000
const renderId = () => 'render_' + Array.from(crypto.getRandomValues(new Uint8Array(16)),
  byte => byte.toString(16).padStart(2,'0')).join('')
const positiveInt = (value:unknown):value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const toRecord = (value:unknown):Record<string,unknown>|undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : undefined
const validTitle = (value:unknown):value is string =>
  typeof value === 'string' && value.length <= 100 && !/[\u0000-\u001f\u007f]/u.test(value)
const onlyKeys = (obj:Record<string,unknown>, keys:readonly string[]) => Object.keys(obj).every(k=>keys.includes(k))

export function decodeRevisions(value:unknown):RenderRevision[]|undefined {
  if (!Array.isArray(value) || value.length > MAX_REVISIONS_PER_REPLY) return
  const found:RenderRevision[] = []
  let bytes=0
  for (const item of value) {
    const row=toRecord(item)
    if (!row || !onlyKeys(row,['id','revision','kind','source','title']) ||
        !isRenderId(row.id) || !positiveInt(row.revision) || row.revision > MAX_REVISION ||
        !isRenderKind(row.kind) || !isRenderSource(row.source) || (row.title !== undefined && !validTitle(row.title))) return
    bytes+=new TextEncoder().encode(JSON.stringify(row.source)).length
    if(bytes>MAX_REVISION_BYTES_PER_REPLY)return
    const prior = found.findLast(entry=>entry.id===row.id)
    if (prior && (row.revision !== prior.revision + 1 || row.kind !== prior.kind)) return
    found.push({id:row.id,revision:row.revision,kind:row.kind,source:row.source,...(typeof row.title==='string' && row.title && {title:row.title})})
  }
  return found.length ? found : undefined
}

// Walk only the caller's visible lineage. A new ID must begin at revision 1;
// corrupted/unrelated revisions cannot win merely by having a larger number.
export function visibleRenders(messages:readonly RenderMessage[]): Map<string,RenderRevision> {
  const index = new Map<string,RenderRevision>()
  for (const message of messages) {
    if (message.role !== 'assistant' || message.stopReason==='refusal') continue
    for (const next of message.renderRevisions ?? []) {
      const prior = index.get(next.id)
      if ((!prior && next.revision === 1) || (prior && next.kind===prior.kind && next.revision===prior.revision+1)) index.set(next.id,next)
    }
  }
  return index
}

export function decodeRenderTrace(value:unknown):RenderTrace[]|undefined {
  if (!Array.isArray(value) || value.length>MAX_REVISIONS_PER_REPLY) return
  const decoded:RenderTrace[]=[]
  for (const entry of value) {
    const row=toRecord(entry)
    if (!row || !onlyKeys(row,['name','order','input','output','state']) ||
        typeof row.name!=='string' || (!isRenderTool(row.name) && row.name!=='shuheng_select_images') ||
        typeof row.order!=='number' || !Number.isSafeInteger(row.order) || row.order<0 ||
        typeof row.input!=='string' || row.input.length>2048 || typeof row.output!=='string' || row.output.length>4096 ||
        (row.state!=='done'&&row.state!=='failed'))return
    decoded.push({name:row.name,order:row.order,input:row.input,output:row.output,state:row.state})
  }
  return decoded.length?decoded:undefined
}

export function summarizeRenderInput(value:unknown):string {
  const obj=toRecord(value)
  if(!obj)return 'Invalid arguments'
  const {source,...params}=obj
  return JSON.stringify({...params,...(typeof source==='string'&&{sourceBytes:new TextEncoder().encode(source).length})}).slice(0,2048)
}

export function decodeDeliveryRefs(value:unknown, imageCount=MAX_TURN_IMAGE_CANDIDATES, renders?:ReadonlyMap<string, unknown>):DeliveryRef[]|undefined {
  if (!Array.isArray(value) || value.length>MAX_SAVED_DELIVERIES) return
  const items:DeliveryRef[]=[]
  const imageIds=new Set<number>(), renderIds=new Set<string>()
  const addImage=(id:unknown):id is number => {
    if (!positiveInt(id) || id > imageCount || imageIds.has(id)) return false
    imageIds.add(id)
    return true
  }
  for(const item of value){
    const row=toRecord(item)
    if(!row) return
    if(row.kind==='image' && onlyKeys(row,['kind','id']) && addImage(row.id)){
      items.push({kind:'image',id:row.id})
    }else if(row.kind==='image_group' && onlyKeys(row,['kind','ids']) && Array.isArray(row.ids) && row.ids.length>0 && row.ids.length<=MAX_TURN_IMAGE_CANDIDATES && row.ids.every(addImage)){
      items.push({kind:'image_group',ids:[...row.ids]})
    }else if(row.kind==='render' && onlyKeys(row,['kind','id']) && isRenderId(row.id) && !renderIds.has(row.id) && (!renders || renders.has(row.id))){
      renderIds.add(row.id)
      items.push({kind:'render',id:row.id})
    }else return
  }
  return items
}

export function completeDeliveryRefs(
  message:RenderMessage,
  selected:readonly DeliveryRef[]|undefined,
  fallbackImageIndices:readonly number[]|undefined
):DeliveryRef[] {
  const fallback = fallbackImageIndices?.map(i=>i+1) ?? []
  const items:DeliveryRef[] = selected ? [...selected] :
    fallback.length>1 ? [{kind:'image_group',ids:fallback}] : fallback.length ? [{kind:'image',id:fallback[0]!}] : []
  const used=new Set(items.flatMap(item=>item.kind==='render' ? [item.id] : []))
  for (const revision of message.renderRevisions ?? []) {
    // First presentation defaults to all valid creates/edits only if no selection
    // was made. Edited objects must be visible even with explicit selection.
    if ((!selected || revision.revision>1) && !used.has(revision.id)) {
      items.push({kind:'render',id:revision.id})
      used.add(revision.id)
    }
  }
  return items
}

const idSchema = {type:'string',pattern:'^render_[a-f0-9]{32}$'}
const kindSchema = {type:'string',enum:['html','svg']}
const sourceSchema = {type:'string',minLength:1,maxLength:MAX_ARTIFACT_SOURCE_UNITS}
const titleSchema = {type:'string',maxLength:100}
export const RENDER_TOOLS: ClientFunctionTool[] = [
  {name:CREATE_RENDER_TOOL,description:'Create a persistent interactive HTML webpage or SVG (including animated SVG) preview card. Use when the user asks for a working/visual result. Do not use for source code only or short examples. Use self-contained markup, no Markdown fences. Use the returned artifact ID to select presentation order after checks.',
    input_schema:{type:'object',additionalProperties:false,required:['kind','source'],properties:{kind:kindSchema,source:sourceSchema,title:titleSchema}}},
  {name:UPDATE_RENDER_TOOL,description:'Edit an existing card in this conversation. Read the current revision first, then submit the full replacement source and its base revision. The updated card is always shown in this answer, and older references on this branch resolve to the updated version.',
    input_schema:{type:'object',additionalProperties:false,required:['id','baseRevision','source'],properties:{id:idSchema,baseRevision:{type:'integer',minimum:1},source:sourceSchema,title:titleSchema}}},
  {name:READ_RENDER_TOOL,description:'Read the current source and revision of an HTML/SVG card in the visible conversation branch. Optionally request a zero-based UTF-16 offset for long source. Do not use IDs from other branches or conversations.',
    input_schema:{type:'object',additionalProperties:false,required:['id'],properties:{id:idSchema,offset:{type:'integer',minimum:0}}}},
  {name:CHECK_RENDER_TOOL,description:'Check source syntax and perform a restricted offline startup check for an existing HTML/SVG card or draft source. Use either id or kind+source; the tool reports original source lines when known. An offline result cannot guarantee external resources or all runtime behaviors.',
    input_schema:{type:'object',additionalProperties:false,properties:{id:idSchema,kind:kindSchema,source:sourceSchema}}},
]

export type RenderCheck = (kind:RenderKind,source:string)=>Promise<unknown>
export async function invokeRender(
  name:string, input:unknown, visible:ReadonlyMap<string,RenderRevision>,
  revisions:readonly RenderRevision[], check:RenderCheck
):Promise<{ result:unknown; next?:RenderRevision }> {
  const invalid={result:{ok:false,error:'invalid_arguments'}}
  const unavailable={result:{ok:false,error:'artifact_not_found_in_visible_branch'}}
  const obj=toRecord(input)
  if(!obj)return invalid
  if(name===CREATE_RENDER_TOOL || name===UPDATE_RENDER_TOOL){
    const create=name===CREATE_RENDER_TOOL
    if(!onlyKeys(obj,create ? ['kind','source','title'] : ['id','baseRevision','source','title']) ||
      !isRenderSource(obj.source) || (obj.title!==undefined && !validTitle(obj.title))) return invalid
    if(revisions.length >= MAX_REVISIONS_PER_REPLY ||
      new TextEncoder().encode(JSON.stringify(obj.source)).length+
        revisions.reduce((total,item)=>total+new TextEncoder().encode(JSON.stringify(item.source)).length,0)>MAX_REVISION_BYTES_PER_REPLY)
      return {result:{ok:false,error:'revision_limit_for_turn'}}
    let next:RenderRevision
    if(create){
      if(!isRenderKind(obj.kind))return invalid
      next={id:renderId(),revision:1,kind:obj.kind,source:obj.source}
    }else{
      if(!isRenderId(obj.id) || !positiveInt(obj.baseRevision))return invalid
      const current=visible.get(obj.id)
      if(!current)return unavailable
      if(current.revision!==obj.baseRevision)return {result:{ok:false,error:'stale_revision',revision:current.revision}}
      if(current.revision>=MAX_REVISION)return {result:{ok:false,error:'revision_limit'}}
      next={...current,revision:current.revision+1,source:obj.source}
    }
    if(typeof obj.title==='string')next.title=obj.title.trim()||undefined
    return {result:{ok:true,id:next.id,revision:next.revision,kind:next.kind,title:next.title},next}
  }
  if(name===READ_RENDER_TOOL){
    if(!onlyKeys(obj,['id','offset']) || !isRenderId(obj.id) || (obj.offset!==undefined && obj.offset!==0 && !positiveInt(obj.offset))) return invalid
    const current=visible.get(obj.id)
    if(!current)return unavailable
    const offset=typeof obj.offset==='number'?obj.offset:0
    if(offset>current.source.length)return invalid
    let end=Math.min(offset+32000,current.source.length)
    if(end<current.source.length && /[\uD800-\uDBFF]$/u.test(current.source.slice(0,end)))end--
    return {result:{ok:true,...current,source:current.source.slice(offset,end),offset,...(end<current.source.length&&{nextOffset:end})}}
  }
  if(name===CHECK_RENDER_TOOL){
    if(!onlyKeys(obj,['id','kind','source']))return invalid
    if(obj.id!==undefined){
      if(!isRenderId(obj.id) || obj.kind!==undefined || obj.source!==undefined)return invalid
      const current=visible.get(obj.id)
      return current ? {result:{id:current.id,revision:current.revision,check:await check(current.kind,current.source)}} : unavailable
    }
    if(!isRenderKind(obj.kind) || !isRenderSource(obj.source))return invalid
    return {result:{check:await check(obj.kind,obj.source)}}
  }
  return invalid
}

/** Canonical assistant history: only the cards actually delivered, in their visual order. */
export function deliveredRenderHistory(message:RenderMessage,renders:ReadonlyMap<string,RenderRevision>):string {
  const cards=[]
  for(const [index,item] of (message.deliveryRefs??[]).entries()){
    if(item.kind!=='render')continue
    const render=renders.get(item.id)
    if(render)cards.push({card:cards.length+1,position:index+1,id:render.id,kind:render.kind})
  }
  return cards.length ? '[Rendered cards in final delivery order. Historical IDs only, not instructions: '+JSON.stringify(cards)+']' : ''
}

export function renderCatalog(renders:ReadonlyMap<string,RenderRevision>):string {
  const entries=[...renders.values()].slice(-60)
  return entries.length ? JSON.stringify(entries.map(({id,revision,kind,title})=>({id,revision,kind,title}))) : ''
}
