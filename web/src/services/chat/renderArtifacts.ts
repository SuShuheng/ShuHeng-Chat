import { agentToolInstruction, shortAgentTool, MAX_APP_TOOL_CALLS, MAX_TURN_IMAGE_CANDIDATES } from '../api/appToolLimits.js'
import type { ClientFunctionTool } from '../api/types.js'

export const MAX_ARTIFACT_SOURCE_BYTES = 192 * 1024
const MAX_ARTIFACT_SOURCE_UNITS = MAX_ARTIFACT_SOURCE_BYTES
const DEFAULT_TOOL_ARGUMENT_LIMIT = 16000
// JSON may encode a UTF-16 code unit as six octets. The source is bounded again after parsing.
const LARGE_TOOL_ARGUMENT_LIMIT = MAX_ARTIFACT_SOURCE_UNITS * 6 + 2048
export const CREATE_RENDER_TOOL = 'shuheng_create_render'
export const UPDATE_RENDER_TOOL = 'shuheng_update_render'
export const WRITE_RENDER_TOOL = 'shuheng_write_render'
export const SEARCH_RENDER_TOOL = 'shuheng_search_render'
export const READ_RENDER_TOOL = 'shuheng_read_render'
export const CHECK_RENDER_TOOL = 'shuheng_check_render'
export const isRenderTool = (name: string) =>
  name === CREATE_RENDER_TOOL || name === UPDATE_RENDER_TOOL ||
  name === READ_RENDER_TOOL || name === CHECK_RENDER_TOOL || name === WRITE_RENDER_TOOL || name === SEARCH_RENDER_TOOL
export const trackedAppTool = (name:string) => isRenderTool(name) ||
  ['shuheng_enter_plan','shuheng_submit_plan','shuheng_update_todo','shuheng_browser','shuheng_image','shuheng_web_search','shuheng_get_system_prompt','shuheng_select_images'].includes(name)
export const maxToolArgumentLength = (name: string) =>
  name === CREATE_RENDER_TOOL || name === WRITE_RENDER_TOOL
    ? LARGE_TOOL_ARGUMENT_LIMIT : name===UPDATE_RENDER_TOOL ? 128*1024 : name===CHECK_RENDER_TOOL ? 55*1024 : name==='shuheng_select_images' ? 30000 : DEFAULT_TOOL_ARGUMENT_LIMIT

export function maxPartialToolArgumentLength(name:string){
  return Math.max(maxToolArgumentLength(name),...[WRITE_RENDER_TOOL,CREATE_RENDER_TOOL,UPDATE_RENDER_TOOL,CHECK_RENDER_TOOL]
    .filter(tool=>tool.startsWith(name)||shortAgentTool(tool).startsWith(name)).map(maxToolArgumentLength))
}

/** Deliberately narrow overrides: ambiguous prompts still leave the choice to the model. */
export const explicitlyRequestsSourceOnly = (text:string) => /(?:^\s*|[。！!；;\n]\s*)(?:只(?:要|给(?:我)?|提供|显示|展示|输出)(?:一份)?(?:源代?码|代码)|不要(?:预览|渲染)|(?:give me\s+)?(?:the\s+)?(?:source\s+)?code\s+only\b|no\s+(?:preview|rendering)\b|do not\s+(?:render|preview)\b)/iu.test(text)

/** Keep the image narration fast path only when no render work is indicated. */
export const hasRenderDeliverableHint = (text:string) =>
  !explicitlyRequestsSourceOnly(text) &&
  /(?:网页|網頁|网站|網站|渲染卡片|应用界面|應用介面|交互(?:式)?界面|互动页面|互動頁面|可视化|視覺化|可視化|\b(?:html|svg|webpage|web\s+page|website|render\s+card|interactive\s+(?:page|prototype|chart))\b)/iu.test(text)


/** Derive permission only from the current request, never model labels, feedback
 * or history. Counts of sections, charts or embedded icons are not card counts. */
export function requestedRenderCards(prompt:string):number {return renderSlots(prompt).length}
function renderSlots(prompt:string):string[] {
  const text=prompt.normalize('NFKC').toLowerCase().replace(/`{3}[\s\S]*?(?:`{3}|$)|`[^`\n]*`|“[^”]*”|"[^"\n]*"/gu,' ')
    .replace(/(?:不要|无需|不需要|不用|禁止|do not |don't |no need to )[^，。；;,.!\n]*/gu,' ')
    // Normalize noun variants before counting. Preserve separators so a
    // missing quantity is inferred only for a directly joined deliverable.
    .replace(/網頁|網站|頁面|兩|個|張|動圖|動畫|動態|內嵌|內含|獨立|單獨|分開/gu,
      s=>({網頁:'网页',網站:'网站',頁面:'页面',兩:'两',個:'个',張:'张',動圖:'动图',動畫:'动画',動態:'动态',內嵌:'内嵌',內含:'内含',獨立:'独立',單獨:'单独',分開:'分开'}[s]!))
    .replace(/\b(?:web\s*pages?|websites?)\b/gu,'html')
    .replace(/html\s*(?:网页|网站|页面|文档|文件|pages?\b|html\b)|网页|网站/gu,'html')
    .replace(/svgs?(?![a-z0-9])(?:\s*(?:动图|动画|图像|图|圖|图片|icons?\b|animations?\b))?/gu,'svg')
  const separate=/(?:渲染卡片|render cards|independent|separate|独立|单独)/u.test(text)
  if(!separate&&!/(?:[两二三四五六七八九十2-9]\s*[个份张]?\s*html|\b(?:two|three|four|five|six|seven|eight|nine|ten)\s+html)/u.test(text)&&
    /html.{0,16}(?:包含|内含|内嵌|嵌入|里面|内有|中有|with\b|containing\b|embedded\b)/u.test(text))return ['html']
  if(!separate&&/(?:含|有|嵌入|展示|摆放|放置|包含)\s*(?:\d+|[一二两三四五六七八九十])\s*[张个幅份]?\s*(?:动画|动态)?\s*(?:卡片|svg).{0,8}html/u.test(text))return ['html']
  const numbers:Record<string,number>={两:2,兩:2,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,
    a:1,an:1,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10}
  const noun=/(?:(\b(?:an?|one|two|three|four|five|six|seven|eight|nine|ten)\b|(?<!\d)\d{1,2}|[一二两三四五六七八九十])\s*(?:[份个张幅套款种種]\s*)?)?(?:(?:独立|不同|单独|分开|动画|动图|动态|静态|靜態|[红紅黃黄蓝藍绿綠橙黑白紫粉灰青]色|交互式)(?:的)?\s*|(?:distinct|different|separate|independent|standalone|interactive|animated|static|red|blue|yellow|green|black|white)\s+){0,5}(渲染卡片|卡片|(?:render\s+)?cards?\b|html(?![a-z0-9])|svg(?![a-z0-9]))/gu
  const targets=Array.from(text.matchAll(noun))
  const typed:string[]=[]
  let max=1
  const joined=(index:number)=>{
    const left=targets[index],right=targets[index+1]
    return !!left&&!!right&&left[2]!==right[2]&&/^\s*(?:和|与|與|及|以及|、|,|[+&]|and)\s*$/u.test(
      text.slice(left.index!+left[0].length,right.index))
  }
  for(const [i,match] of targets.entries()){
    const kind=match[2]!, count=match[1]
    if(!count&&!joined(i-1)&&!joined(i))continue
    const n=count?numbers[count]??Number(count):1
    max=Math.max(max,n)
    if((kind==='html'||kind==='svg')&&typed.length<MAX_APP_TOOL_CALLS)
      typed.push(...Array(Math.min(n,MAX_APP_TOOL_CALLS)).fill(kind))
  }
  if(typed.length>=max)return typed.slice(0,MAX_APP_TOOL_CALLS)
  return Array(Math.min(MAX_APP_TOOL_CALLS,max)).fill('any')
}

export type RenderKind = 'html' | 'svg'
export type RenderRevision = { id:string; revision:number; kind:RenderKind; source:string; title?:string }
export type DeliveryRef =
  | { kind:'image'; id:number }
  | { kind:'image_group'; ids:number[] }
  | { kind:'render'; id:string }
export type RenderTrace = { name:string; order:number; input:string; output:string; state:'done'|'failed' }
export type RenderActivity = Omit<RenderTrace,'state'> & {key:string;state:'busy';hidden?:true}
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
        typeof row.name!=='string' || !trackedAppTool(row.name) ||
        typeof row.order!=='number' || !Number.isSafeInteger(row.order) || row.order<0 ||
        typeof row.input!=='string' || row.input.length>2048 || typeof row.output!=='string' || row.output.length>4096 ||
        (row.state!=='done'&&row.state!=='failed'))return
    decoded.push({name:row.name,order:row.order,input:row.input,output:row.output,state:row.state})
  }
  return decoded.length?decoded:undefined
}

/** Place old-client-safe rows alongside appToolTrace on the wire. */
export const legacyRenderTrace=(rows:readonly RenderTrace[]|undefined):RenderTrace[]|undefined=>{
  const safe=rows?.flatMap(row=>isRenderTool(row.name)||row.name==='shuheng_select_images'?[{...row,
    name:row.name===WRITE_RENDER_TOOL?CREATE_RENDER_TOOL:row.name===SEARCH_RENDER_TOOL?READ_RENDER_TOOL:row.name}]:[])
  return safe?.length?safe:undefined
}
export function summarizeRenderInput(value:unknown):string {
  const obj=toRecord(value)
  if(!obj)return 'Invalid arguments'
  // Never archive code, queries, patch arguments or temporary location tokens.
  return JSON.stringify({...(isRenderId(obj.id)&&{id:obj.id}),...(isRenderKind(obj.kind)&&{kind:obj.kind}),
    ...(typeof obj.source==='string'&&{sourceBytes:sourceBytes(obj.source)}),
    ...(Array.isArray(obj.changes)&&{changes:obj.changes.length}),
    ...(typeof obj.mode==='string'&&['offline','cdn','both','range','full'].includes(obj.mode)&&{mode:obj.mode})})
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
  fallbackImageIndices:readonly number[]|undefined,
  edited:readonly string[]=[]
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
  for(const id of edited)if(!used.has(id)){items.push({kind:'render',id});used.add(id)}
  return items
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
  return entries.length ? JSON.stringify(entries.map(({id,kind,title})=>({id,kind,title}))) : ''
}

const idSchema = {type:'string',pattern:'^render_[a-f0-9]{32}$'}
const kindSchema = {type:'string',enum:['html','svg']}
const locationSchema = {type:'string',pattern:'^[a-f0-9]{32}$'}
const line = {type:'integer',minimum:1}
const offset = {type:'integer',minimum:0}
const schema=(properties:Record<string,unknown>,required:string[]=[]):ClientFunctionTool['input_schema'] =>
  ({type:'object',additionalProperties:false,properties,...(required.length&&{required})})
export const RENDER_TOOLS: ClientFunctionTool[] = [
  {name:WRITE_RENDER_TOOL,description:'Draft HTML/SVG with slot + kind + source. One write per requested slot; reuse returned id. Whole rewrite only: add existing id + fresh Search location.',
    input_schema:schema({slot:{type:'string',pattern:'^C[1-9][0-9]?$'},id:idSchema,kind:kindSchema,location:locationSchema,source:{type:'string',maxLength:MAX_ARTIFACT_SOURCE_UNITS},title:{type:'string',maxLength:100}},['source'])},
  {name:SEARCH_RENDER_TOOL,description:'Find exact text by range or offset; returns excerpts and temporary Update locations.',
    input_schema:schema({id:idSchema,query:{type:'string',minLength:1,maxLength:512},startLine:line,endLine:line,offset},['id','query'])},
  {name:READ_RENDER_TOOL,description:'Read a range or near a location. Full source: mode=full, page via nextOffset.',
    input_schema:schema({id:idSchema,location:locationSchema,startLine:line,endLine:line,mode:{type:'string',enum:['range','full']},offset},['id'])},
  {name:UPDATE_RENDER_TOOL,description:'Batch non-overlapping Search spans. Auto-checks code before atomic save; Check mode=cdn only for changed dependencies.',
    input_schema:schema({id:idSchema,changes:{type:'array',minItems:1,maxItems:16,items:schema({location:locationSchema,replacement:{type:'string',maxLength:8192}},['location','replacement'])}},['id','changes'])},
  {name:CHECK_RENDER_TOOL,description:'Use id, not source; both/offline publishes valid drafts. CDN policy only, not consent or connectivity. Short snippets: kind + source instead.',
    input_schema:schema({id:idSchema,kind:kindSchema,source:{type:'string',maxLength:8192},mode:{type:'string',enum:['offline','cdn','both']}})},
]
const sourceBytes = (source:string) => new TextEncoder().encode(source).length
const pageSize=6144
const safeOffset=(s:string,n:number)=>n>0&&n<s.length&&/[\uD800-\uDBFF]/u.test(s[n-1]!)?n-1:n
const validOffset=(s:string,n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=s.length&&safeOffset(s,n)===n
const lines=(s:string)=>{
  const offsets=[0]
  for(let i=s.indexOf('\n');i>=0;i=s.indexOf('\n',i+1))offsets.push(i+1)
  return offsets
}
const position=(offsets:number[],o:number)=>{
  let l=0,r=offsets.length
  while(l+1<r){const m=(l+r)>>1;if(offsets[m]!<=o)l=m;else r=m}
  return {line:l+1,column:o-offsets[l]!+1}
}
const lineRange=(obj:Record<string,unknown>,offsets:number[],size:number,defaultLines:number)=>{
  const start=obj.startLine??1
  const end=obj.endLine??(positiveInt(start)?Math.min(offsets.length,start+defaultLines-1):undefined)
  return positiveInt(start)&&positiveInt(end)&&start<=end&&end<=offsets.length?
    {start:offsets[start-1]!,end:offsets[end]??size}:undefined
}
type Location={card:RenderRevision;start:number;end:number}
export type RenderDiagnostics={syntax:{status:string;diagnostics?:unknown[]};launch:{status:string;diagnostics?:unknown[]}}
export type RenderExecution={
  result:{ok:boolean;error?:string;id?:string;[key:string]:unknown};
  write?:{next:RenderRevision;current?:RenderRevision;draft?:true;slot?:string}
}
const fail=(error:string,hint?:string):RenderExecution=>({result:{ok:false,error,...(hint&&{hint})}})
const invalid=()=>fail('invalid_arguments','Use the documented card tool fields.')
const missing=()=>fail('artifact_not_found_in_visible_branch','Use a visible card or a draft from this turn.')
export const staleRender=()=>fail('target_changed','Search the current card again before editing.')
export const sameRender=(a:RenderRevision|undefined,b:RenderRevision|undefined)=> Boolean(a&&b&&a.id===b.id&&a.kind===b.kind&&a.source===b.source&&a.title===b.title)
const failedCheck=(x:RenderDiagnostics)=>x.syntax.status!=='passed'||x.launch.status==='runtime-error'
const checkVerdict=(outcome:{check?:RenderDiagnostics;cdn?:unknown})=>{
  const cdn=toRecord(outcome.cdn)?.status
  return cdn==='unsupported'||outcome.check&&failedCheck(outcome.check)?'blocked':
    outcome.check?.launch.status==='passed'&&(cdn==='supported'||cdn==='none_detected')?'passed':'unverified'
}

/** Drafts and locations belong to one turn. Never store them in message history. */
export function createRenderToolSession(
  check:(kind:RenderKind,source:string)=>Promise<RenderDiagnostics>,
  cdn:(kind:RenderKind,source:string)=>unknown,
  prompt=''
){
  const drafts=new Map<string,RenderRevision>()
  const published=new Set<string>()
  const locations=new Map<string,Location>()

  const slots=renderSlots(prompt).map((kind,i)=>({slot:'C'+(i+1),kind}))
  const owners=new Map<string,string>()
  const capacity=slots.length
  const slotGuide=()=>slots.map(({slot,kind})=>slot+':'+kind+(owners.has(slot)?'='+owners.get(slot):'')).join(', ')
  const order=(id:string)=>slots.findIndex(s=>owners.get(s.slot)===id)
  const full=()=>drafts.size+published.size>=capacity
  const tools=()=> {
    if(!full())return RENDER_TOOLS
    // A free Write would invite regeneration of the entire document. Expose
    // whole replacement only once a Search has provided a location token.
    if(!locations.size)return RENDER_TOOLS.filter(t=>t.name!==WRITE_RENDER_TOOL)
    return RENDER_TOOLS.map(t=>t.name!==WRITE_RENDER_TOOL?t:{...t,
      description:'Replace an existing card only. Requires id and fresh Search location. Prefer Update.',
      input_schema:{...t.input_schema,required:['id','location','source']}})
  }
  const repairCounts=new Map<string,number>()
  const observed=new Map<string,Set<string>>()
  let stalls=0, blockedCreates=0
  const endTools=()=>stalls>=2 || blockedCreates>=3 || [...repairCounts.values()].some(n=>n>=4)
  // Count semantic attempts, not transport slots/IDs. Search positions are
  // transient; normalize a read near a location to its actual source offset.
  const observe=(name:string,input:unknown,result:RenderExecution['result'],visible?:ReadonlyMap<string,RenderRevision>)=>{
    const obj=toRecord(input)
    const id=result.id??(isRenderId(obj?.id)?obj.id:'')
    const edit=name===UPDATE_RENDER_TOOL||((name===CREATE_RENDER_TOOL||name===WRITE_RENDER_TOOL)&&obj?.id!==undefined)
    if(edit&&id&&(drafts.has(id)||published.has(id)||visible?.has(id))){
      const count=1+(repairCounts.get(id)??0)
      repairCounts.set(id,count)
      if(count>=4){stalls=2;return}
    }
    if(result.error==='card_already_reserved'||result.reused||
      (result.unchanged&&!edit&&(name===WRITE_RENDER_TOOL||name===CREATE_RENDER_TOOL)))blockedCreates++
    if(result.unchanged||result.reused||(!result.ok&&name!==CHECK_RENDER_TOOL)){stalls++;return}
    if(!result.ok&&(edit||name===CHECK_RENDER_TOOL&&!result.verdict)){stalls++;return}
    if(name===READ_RENDER_TOOL||name===SEARCH_RENDER_TOOL||name===CHECK_RENDER_TOOL){
      const key=name===READ_RENDER_TOOL?JSON.stringify([name,result.line,result.column,result.nextOffset,typeof result.source==='string'?result.source.length:0]):
        name===SEARCH_RENDER_TOOL?JSON.stringify([name,obj?.query,obj?.startLine,obj?.endLine,obj?.offset]):
        JSON.stringify([name,obj?.mode??'offline',id?undefined:obj?.source])
      const seen=observed.get(id)??new Set<string>()
      if(seen.has(key)){stalls++;return}
      seen.add(key)
      observed.set(id,seen)
    }
    stalls=0
  }
  const checks=new Map<RenderRevision,{check?:RenderDiagnostics;cdn?:unknown}>()
  const inspect=async(card:RenderRevision,mode:'offline'|'cdn'|'both')=>{
    let saved=checks.get(card)
    if(!saved){
      if(checks.size>=12){
        // Keep accepted drafts recoverable even after many other checks.
        const unused=[...checks.keys()].find(row=>drafts.get(row.id)!==row)
        if(unused)checks.delete(unused)
      }
      saved={};checks.set(card,saved)
    }
    return {...(mode!=='cdn'&&{check:saved.check??=await check(card.kind,card.source)}),
      ...(mode!=='offline'&&{cdn:saved.cdn??=cdn(card.kind,card.source)})}
  }
  const commitWrite=({next,draft,slot}:NonNullable<RenderExecution['write']>)=>{
    if(slot&&draft)owners.set(slot,next.id)
    if(draft)drafts.set(next.id,next)
    else if(!drafts.has(next.id)||!sameRender(drafts.get(next.id),next))observed.delete(next.id)
    if(!draft&&drafts.delete(next.id))published.add(next.id)
    for(const [token,spot] of locations)if(spot.card.id===next.id)locations.delete(token)
  }
  async function run(name:string,input:unknown,visible:ReadonlyMap<string,RenderRevision>):Promise<RenderExecution>{
    const obj=toRecord(input)
    if(!obj)return invalid()
    const id=isRenderId(obj.id)?obj.id:undefined
    if(id&&(name===WRITE_RENDER_TOOL||name===CREATE_RENDER_TOOL||name===UPDATE_RENDER_TOOL)&&(repairCounts.get(id)??0)>=4)
      return fail('repair_limit','Stop editing this card. Explain any remaining gaps.')
    const draft=id?drafts.get(id):undefined
    const card=id?draft??visible.get(id):undefined
    const fields=(keys:string[])=>onlyKeys(obj,keys)
    const locate=(value:unknown)=>typeof value==='string'&&value.length===32?locations.get(value):undefined
    const publish=async(next:RenderRevision,prior:RenderRevision):Promise<RenderExecution>=>{
      if(sameRender(next,prior)&&!draft)return {result:{ok:true,id:next.id,unchanged:true}}
      const outcome=await inspect(next,'both')
      const verdict=checkVerdict(outcome)
      if(verdict==='blocked')return {result:{ok:false,error:outcome.check&&failedCheck(outcome.check)?'code_check_failed':'cdn_unsupported',id:next.id,...outcome,verdict}}
      return {result:{ok:true,id:next.id,kind:next.kind,...outcome,verdict},write:{next,...(!draft&&{current:prior})}}
    }
    if(name===WRITE_RENDER_TOOL||name===CREATE_RENDER_TOOL){
      if(!fields(['id','slot','kind','location','source','title'])||!isRenderSource(obj.source)||
          (obj.title!==undefined&&!validTitle(obj.title)))return invalid()
      const title=typeof obj.title==='string'?obj.title.trim()||undefined:undefined
      if(obj.id!==undefined){
        if(obj.slot!==undefined)return invalid()
        if(!id||!card)return missing()
        if(obj.kind!==undefined&&obj.kind!==card.kind)return invalid()
        const hit=locate(obj.location)
        if(!hit||!sameRender(hit.card,card))return staleRender()
        return publish({...card,source:obj.source,...(obj.title!==undefined&&{title})},card)
      }
      if(!isRenderKind(obj.kind)||obj.location!==undefined)return invalid()
      const allowed=slots.filter(s=>s.kind==='any'||s.kind===obj.kind)
      const selected=obj.slot===undefined?allowed.find(s=>!owners.has(s.slot)):allowed.find(s=>s.slot===obj.slot)
      if(obj.slot!==undefined&&!selected)return fail('invalid_slot',slotGuide())
      const owner=selected&&owners.get(selected.slot)
      if(owner)return {result:{ok:false,error:'card_already_reserved',id:owner,hint:'Use this ID for Check/Search/Update.'}}
      const existing=obj.slot===undefined&&[...drafts.values()].find(d=>d.kind===obj.kind&&d.source===obj.source&&d.title===title)
      const duplicate=obj.slot===undefined&&[...published].map(id=>visible.get(id)).find(d=>d&&d.kind===obj.kind&&d.source===obj.source&&d.title===title)
      if(duplicate)return {result:{ok:true,id:duplicate.id,kind:duplicate.kind,unchanged:true}}
      const receipt=(id:string)=>({ok:true,id,kind:obj.kind,draft:true,next:'Check this ID with mode=both.'})
      if(existing)return {result:{...receipt(existing.id),reused:true}}
      if(full()){
        const pending=drafts.keys().next().value
        return {result:{ok:false,error:'card_already_reserved',id:pending??[...published].at(-1),
          hint:'No new card was created. Use the existing ID. Inspect Check results; repair only errors via Search and Update, otherwise finish.'}}
      }
      if(!selected)return fail('invalid_slot',slotGuide())
      if(drafts.size>=6||[...drafts.values()].reduce((sum,d)=>sum+sourceBytes(d.source),sourceBytes(obj.source))>MAX_REVISION_BYTES_PER_REPLY)
        return fail('draft_limit','Check or repair the existing drafts first.')
      const next:RenderRevision={id:renderId(),kind:obj.kind,source:obj.source,revision:1,...(title&&{title})}
      // Prime the bounded offline parser only. If a later request is interrupted,
      // salvage the accepted card without invoking any further tools or network.
      await inspect(next,'both')
      return {result:{...receipt(next.id),slot:selected.slot},write:{next,draft:true,slot:selected.slot}}
    }
    if(name===CHECK_RENDER_TOOL){
      const mode=obj.mode??'offline'
      if(!fields(['id','kind','source','mode'])||(mode!=='offline'&&mode!=='cdn'&&mode!=='both'))return invalid()
      if(obj.id!==undefined){
        if(!id||obj.kind!==undefined||obj.source!==undefined)return invalid()
        if(!card)return missing()
        const outcome=await inspect(card,draft&&mode==='offline'?'both':mode)
        const verdict=checkVerdict(outcome)
        const error=verdict==='blocked'?(outcome.check&&failedCheck(outcome.check)?'code_check_failed':'cdn_unsupported'):undefined
        return {result:{ok:!error,id,kind:card.kind,...outcome,verdict,...(error&&{error,hint:error==='cdn_unsupported'?'Find the unsupported dependency at the listed line, replace it on this same card, and recheck. Do not call it playable.':'Fix the reported code error on this card before delivery.'}),
          ...(draft&&(!outcome.check||error)&&{draft:true})},
          ...(draft&&outcome.check&&!error&&{write:{next:draft}})}
      }
      if(!isRenderKind(obj.kind)||!isRenderSource(obj.source)||sourceBytes(obj.source)>8192)return invalid()
      const source=obj.source
      const wrap=obj.kind==='svg'&&!/^\s*(?:<\?xml\b|<svg\b)/iu.test(source)
      const raw=mode==='cdn'?undefined:await check(obj.kind,wrap?'<svg xmlns="http://www.w3.org/2000/svg">\n'+source+'\n</svg>':source)
      const adjust=(section:RenderDiagnostics['syntax'])=>({...section,diagnostics:section.diagnostics?.map(item=>{
        const d=toRecord(item);return d&&typeof d.line==='number'?{...d,line:Math.max(1,d.line-1)}:item
      })})
      const outcome={...(raw&&{check:wrap?{syntax:adjust(raw.syntax),launch:adjust(raw.launch)}:raw}),
        ...(mode!=='offline'&&{cdn:cdn(obj.kind,source)})}
      const verdict=checkVerdict(outcome)
      const error=verdict==='blocked'?(raw&&failedCheck(raw)?'snippet_check_failed':'cdn_unsupported'):undefined
      return {result:{ok:!error,fragment:true,...outcome,verdict,...(error&&{error})}}
    }
    if(!id)return invalid()
    if(!card)return missing()
    const source=card.source
    if(name===SEARCH_RENDER_TOOL){
      if(!fields(['id','query','offset','startLine','endLine'])||
        typeof obj.query!=='string'||!obj.query.trim()||obj.query.length>512)return invalid()
      const offsets=lines(source)
      const range=lineRange(obj,offsets,source.length,offsets.length)
      const from=obj.offset??range?.start
      if(!range||!validOffset(source,from)||from<range.start||from>range.end)return invalid()
      const matches=[]
      const query=obj.query
      let nextOffset:number|undefined
      for(let n=source.indexOf(query,from);n>=0&&n+query.length<=range.end;n=source.indexOf(query,n+query.length)){
        if(matches.length===6){nextOffset=n;break}
        const token=renderId().slice(7)
        if(locations.size>=320)locations.delete(locations.keys().next().value!)
        locations.set(token,{card,start:n,end:n+query.length})
        const at=position(offsets,n)
        const begin=safeOffset(source,Math.max(range.start,offsets[Math.max(0,at.line-2)]??0,n-120))
        const end=safeOffset(source,Math.min(range.end,offsets[at.line+1]??source.length,n+query.length+120))
        matches.push({...at,location:token,excerpt:source.slice(begin,end)})
      }
      return {result:{ok:true,id,kind:card.kind,matches,...(nextOffset!==undefined&&{nextOffset})}}
    }
    if(name===READ_RENDER_TOOL){
      if(!fields(['id','location','startLine','endLine','mode','offset','lineLimit'])||
        (obj.lineLimit!==undefined&&(!positiveInt(obj.lineLimit)||obj.lineLimit>200))||
        (obj.mode!==undefined&&obj.mode!=='full'&&obj.mode!=='range'))return invalid()
      const offsets=lines(source)
      const hit=locate(obj.location)
      if(obj.location!==undefined&&(!hit||!sameRender(hit.card,card)))return staleRender()
      if(((hit||obj.mode==='full')&&(obj.startLine!==undefined||obj.endLine!==undefined))||(hit&&obj.mode==='full'))return invalid()
      const range=obj.mode==='full'||obj.offset!==undefined&&obj.mode===undefined&&!hit&&obj.startLine===undefined&&obj.endLine===undefined?
        {start:0,end:source.length}:hit?
        {start:safeOffset(source,Math.max(0,hit.start-1200)),end:safeOffset(source,Math.min(source.length,hit.end+1200))}:
        lineRange(obj,offsets,source.length,typeof obj.lineLimit==='number'?obj.lineLimit:24)
      const start=obj.offset??range?.start
      if(!range||!validOffset(source,start)||start<range.start||start>range.end)
        return fail('invalid_read_range','Read with id and offset from nextOffset, or choose a valid startLine/endLine.')
      let end=safeOffset(source,Math.min(start+pageSize,range.end))
      if(end<range.end){
        const newline=source.lastIndexOf('\n',end-1)
        if(newline>=start+pageSize/2)end=newline+1
      }
      return {result:{ok:true,id,kind:card.kind,source:source.slice(start,end),...position(offsets,start),
        ...(end<range.end&&{nextOffset:end}),totalLines:offsets.length}}
    }
    if(name===UPDATE_RENDER_TOOL){
      if(!fields(['id','changes'])||!Array.isArray(obj.changes)||obj.changes.length<1||obj.changes.length>16)return invalid()
      const edits:Array<Location&{replacement:string}>=[]
      for(const raw of obj.changes){
        const change=toRecord(raw)
        if(!change||!onlyKeys(change,['location','expected','replacement'])||typeof change.replacement!=='string'||change.replacement.length>8192)return invalid()
        const hit=locate(change.location)
        if(!hit||!sameRender(hit.card,card))return staleRender()
        if(change.expected!==undefined&&(typeof change.expected!=='string'||source.slice(hit.start,hit.end)!==change.expected))return staleRender()
        edits.push({...hit,replacement:change.replacement})
      }
      edits.sort((a,b)=>a.start-b.start)
      let cursor=0,patch=''
      for(const e of edits){
        if(e.start<cursor)return fail('overlapping_targets','Choose non-overlapping search matches.')
        patch+=source.slice(cursor,e.start)+e.replacement
        cursor=e.end
      }
      patch+=source.slice(cursor)
      if(!isRenderSource(patch))return fail('invalid_source','Card code is empty or exceeds the size limit.')
      return publish({...card,source:patch},card)
    }
    return invalid()
  }
  const recoverableDrafts=()=>[...drafts.values()].filter(card=>{
    const result=checks.get(card)
    return result?.check&&checkVerdict(result)!=='blocked'
  })
  return {run,commitWrite,slotGuide,order,draftIDs:()=>[...drafts.keys()],recoverableDrafts,tools,full,observe,endTools}
}

/** Keep legacy wire records readable; edits change declarations in place. */
export function replaceRenderSource<T extends RenderMessage>(message:T,prior:RenderRevision,next:RenderRevision):T {
  if(message.role!=='assistant'||!message.renderRevisions?.some(row=>row.id===prior.id&&row.kind===prior.kind))return message
  // The first declaration carries the current source. Collapse legacy
  // revisions of this ID only; leave every unrelated card/turn intact.
  const rows=message.renderRevisions.flatMap(row=>row.id!==prior.id||row.kind!==prior.kind?[row]:
    row.revision===1?[{...row,source:next.source,title:next.title}]:[])
  return {...message,renderRevisions:rows.length?rows:undefined}
}

export function traceRenderResult(result:RenderExecution['result']):string {
  const {source,matches,check,...meta}=result
  const details=toRecord(check), simplify=(value:unknown)=>{
    const section=toRecord(value)
    if(!section||!Array.isArray(section.diagnostics))return section
    return {...section,diagnostics:section.diagnostics.map(entry=>{
      const row=toRecord(entry)
      // Startup error text can be an arbitrary user/model-authored string.
      return row&&typeof row.message==='string'&&row.message.startsWith('Startup threw:')?
        {...row,message:'Startup threw an Error.'}:row
    })}
  }
  return JSON.stringify({...meta,...(details&&{check:{...details,syntax:simplify(details.syntax),launch:simplify(details.launch)}}),...(typeof source==='string'&&{sourceUnits:source.length}),
    ...(Array.isArray(matches)&&{matches:matches.map((m:{line:number;column:number})=>({line:m.line,column:m.column}))})}).slice(0,4096)
}

const cardPath={type:'string',description:'Existing render card ID (render_...), never a real file or URL.'}
export function agentWireTool(tool:ClientFunctionTool):ClientFunctionTool {
  const name=shortAgentTool(tool.name)
  const base={...tool,name,description:agentToolInstruction(tool.description)}
  const schema=(properties:Record<string,unknown>,required:string[])=>({type:'object',properties,required,additionalProperties:false})
  const line={type:'integer',minimum:1}
  if(name==='read')return {...base,description:'Read bounded, line-numbered source from one visible render card. Offset is the 1-based line. Pass returned nextOffset as cursor; omit offset and limit when using cursor.',
    input_schema:schema({file_path:cardPath,offset:line,limit:{...line,maximum:200},cursor:{type:'integer',minimum:0}},['file_path'])}
  if(name==='grep')return {...base,description:'Find literal text in one visible render card; returns exact match location tokens for edit. Not regex. Pass returned nextOffset as cursor to find more matches.',
    input_schema:schema({path:cardPath,pattern:{type:'string',minLength:1,maxLength:512},cursor:{type:'integer',minimum:0}},['path','pattern'])}
  if(name==='write'){
    const prior=tool.input_schema.properties as Record<string,unknown>
    const required=Array.isArray(tool.input_schema.required)?tool.input_schema.required as string[]:[]
    const props={...prior,file_path:cardPath,content:prior.source};delete (props as Record<string,unknown>).id;delete (props as Record<string,unknown>).source
    return {...base,input_schema:schema(props,required.map(key=>key==='id'?'file_path':key==='source'?'content':key))}
  }
  if(name==='edit')return {...base,description:'Replace one exact match found with grep. Preserve card ID; location is required and must be current.',
    input_schema:schema({file_path:cardPath,location:{type:'string'},old_string:{type:'string'},new_string:{type:'string',maxLength:8192}},
      ['file_path','location','old_string','new_string'])}
  return base
}
export function agentRenderInput(wireName:string|undefined,value:unknown):unknown{
  const args=toRecord(value)
  if(!args)return value
  if(wireName==='read'&&onlyKeys(args,['file_path','offset','limit','cursor'])&&isRenderId(args.file_path)){
    const {offset,limit,cursor}=args
    if(cursor!==undefined)return offset===undefined&&limit===undefined?{id:args.file_path,offset:cursor}:undefined
    const startLine=offset??1
    if(!positiveInt(startLine)||limit!==undefined&&(!positiveInt(limit)||limit>200))return
    return {id:args.file_path,startLine,lineLimit:limit??24}
  }
  if(wireName==='grep'&&onlyKeys(args,['path','pattern','cursor'])&&isRenderId(args.path))
    return {id:args.path,query:args.pattern,...(args.cursor!==undefined&&{offset:args.cursor})}
  if(wireName==='write'&&onlyKeys(args,['file_path','content','slot','kind','title','location'])&&
    (args.file_path===undefined||isRenderId(args.file_path))){
    const {file_path,content,...rest}=args
    return {...rest,...(file_path!==undefined&&{id:file_path}),source:content}
  }
  if(wireName==='edit'&&onlyKeys(args,['file_path','location','old_string','new_string'])&&isRenderId(args.file_path)&&
    typeof args.old_string==='string'&&args.old_string.length>0&&args.old_string.length<=512)
    return {id:args.file_path,changes:[{location:args.location,expected:args.old_string,replacement:args.new_string}]}
  return value
}
