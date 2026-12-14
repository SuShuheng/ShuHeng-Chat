import { useState, type ReactNode } from 'react'
import { useSettings } from '../../services/settings.js'
import type { ServerToolUseBlock, WebFetchToolResultBlock, WebSearchToolResultBlock } from '../../services/api/types.js'
import { IMAGE_TOOL_NAME, imageBatches, type ImageJob } from '../../services/chat/imageJobs.js'
import { CHECK_RENDER_TOOL, CREATE_RENDER_TOOL, READ_RENDER_TOOL, SEARCH_RENDER_TOOL, UPDATE_RENDER_TOOL, WRITE_RENDER_TOOL, type RenderActivity, type RenderTrace } from '../../services/chat/renderArtifacts.js'
import { PUBLIC_SYSTEM_PROMPT_TOOL_NAME, SEARCH_TOOL_NAME } from '../../services/chat/toolLoop.js'
import { SELECT_IMAGES_TOOL_NAME } from '../../services/chat/imageSelection.js'
import { useRenderActivity } from '../../services/chat/renderActivity.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import type { ReplyView, ThinkingStep } from '../../services/chat/view.js'
import { IconBrowseOutline16, IconCheckOutline16, IconChevronRightOutline14, IconEditOutline16, IconLinkOutline16, IconSearchOutline16 } from '../base/icons.js'
import { ReplyArea } from './ReplyArea.js'
import { ImageReply } from './imageGeneration/ImageReply.js'
import './turnTrace.css'

type ToolOutput=WebFetchToolResultBlock|WebSearchToolResultBlock
type Line =
  | {key:string;kind:'think';step:ThinkingStep}
  | {key:string;kind:'web';call:ServerToolUseBlock;answer?:ToolOutput}
  | {key:string;kind:'image';job:ImageJob;ids:number[]}
  | {key:string;kind:'render';trace:RenderTrace|RenderActivity}
const labels = {
  'zh-CN': {search:'网络搜索',open:'打开网页',find:'页内查找',read:'读取链接',generation:'生成图片',edit:'编辑图片',liveSearch:'正在搜索网页',liveBrowse:'正在浏览网页',liveGenerate:'正在生成图像',liveEdit:'正在编辑图像',
    selection:'选择交付图片',group:'已调用工具',runningGroup:'正在调用工具',times:'次',input:'输入',output:'输出',busy:'正在调用',cancelled:'已取消',done:'完成',failed:'失败',unknown:'未确认',empty:'暂无输出',images:'张图片'},
  'zh-TW': {search:'網路搜尋',open:'開啟網頁',find:'頁內查找',read:'讀取連結',generation:'生成圖片',edit:'編輯圖片',liveSearch:'正在搜尋網頁',liveBrowse:'正在瀏覽網頁',liveGenerate:'正在生成圖像',liveEdit:'正在編輯圖像',
    selection:'選擇交付圖片',group:'已呼叫工具',runningGroup:'正在呼叫工具',times:'次',input:'輸入',output:'輸出',busy:'正在呼叫',cancelled:'已取消',done:'完成',failed:'失敗',unknown:'未確認',empty:'暫無輸出',images:'張圖片'},
  'en-US': {search:'Web search',open:'Open webpage',find:'Find in page',read:'Read link',generation:'Generate images',edit:'Edit image',liveSearch:'Searching the web',liveBrowse:'Browsing the web',liveGenerate:'Generating image',liveEdit:'Editing image',
    selection:'Select final images',group:'Tools used',runningGroup:'Calling tools',times:'calls',input:'Input',output:'Output',busy:'Calling',cancelled:'Canceled',done:'Completed',failed:'Failed',unknown:'Unconfirmed',empty:'No output yet',images:'images'},
} as const

function timeline(message:AssistantMessage,waiting:boolean,activity:readonly RenderActivity[]):Line[] {
  const entries:Line[]=[]
  const output=new Map<string,ToolOutput>()
  let imageCount=0
  const jobs=imageBatches(message).map(job=> {
    const ids=job.images.map(()=>++imageCount)
    return {job,ids}
  })
  for(const b of message.blocks)if(b.type==='web_fetch_tool_result'||b.type==='web_search_tool_result')output.set(b.tool_use_id,b)
  let order=0
  const putImages=(at:number)=>{
    const counts=new Map<string,number>();
    (message.appToolTrace??message.renderTrace)?.forEach(trace=>{
      const count=counts.get(trace.name)??0
      counts.set(trace.name,count+1)
      if(trace.order===at)entries.push({key:trace.name+'-'+count,kind:'render',trace})
    })
    for(const trace of activity)if(!trace.hidden&&trace.order===at&&!entries.some(entry=>entry.key===trace.key))
      entries.push({key:trace.key,kind:'render',trace})
    jobs.forEach(({job,ids},i)=>{
      if(job.traceOrder===at)entries.push({key:'image-'+i,kind:'image',job,ids})
    })
  }
  message.blocks.forEach((block,i)=>{
    if(block.type!=='text')putImages(order++)
    if(block.type==='thinking'&&(!message.responses||block.responsePlainThinking)&&(block.thinking.trim() ||
        (waiting && block.startedAt!==undefined && block.endedAt===undefined && block.elapsedSeconds===undefined))) {
      // Deltas already accumulate in each block. Even adjacent blocks are
      // distinct phases; synced ones carry elapsedSeconds instead of endedAt.
      entries.push({key:'thought-'+i,kind:'think',step:{type:'thinking',key:'thought-'+i,blocks:[block]}})
    }else if(block.type==='server_tool_use'){
      entries.push({key:block.id,kind:'web',call:block,answer:output.get(block.id)})
    }
  })
  putImages(order)
  for(const [i,{job,ids}] of jobs.entries()){
    if(job.traceOrder===undefined||job.traceOrder>order)entries.push({key:'image-'+i,kind:'image',job,ids})
  }
  return entries
}

type ToolIconName='search'|'browse'|'link'|'image'|'edit'|'select'
function ToolIcon({name}:{name:ToolIconName}) {
  if(name==='search')return <IconSearchOutline16/>
  if(name==='browse')return <IconBrowseOutline16/>
  if(name==='link')return <IconLinkOutline16/>
  if(name==='edit')return <IconEditOutline16/>
  if(name==='select')return <IconCheckOutline16/>
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2.2" y="2.5" width="11.6" height="11" rx="1.8"/><circle cx="5.8" cy="5.9" r="1"/>
    <path d="m2.6 11 3.3-3 2.1 2L10 8.3l3.4 3"/>
  </svg>
}

function displayToolValue(value:unknown) {
  const brief=typeof value==='string'?value:JSON.stringify(value)??''
  if(typeof value==='string')return value
  return brief.length<=80 ? brief : JSON.stringify(value,null,2)
}

function OpenTool({kind, icon, type, state, input, output, image, sessionId, busy}:{
  kind:'web'|'image'|'selection'|'render';icon:ToolIconName;type:string;state:string;input:unknown;output?:unknown;image?:ImageJob;sessionId:string;busy:boolean
}) {
  const [open,setOpen]=useState(false)
  const t=labels[useSettings(s=>s.locale)]
  const imagePending=image?.state==='pending'
  return <div className="turn-tool-row"><details className="turn-tool" data-turn-tool={kind} data-tool-state={state} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary><span className="turn-tool-summary-content">
      <span className="turn-tool-icon" aria-hidden="true"><ToolIcon name={icon}/></span>
      <span className="turn-tool-label" title={type}>{type}</span><small>· {t[state as 'done'|'failed'|'busy'|'unknown'|'cancelled']}</small>
      <span className="turn-tool-chevron" aria-hidden="true"><IconChevronRightOutline14/></span>
    </span></summary>
    {open&&<div className="turn-tool-detail">
      <div className="turn-tool-detail-row"><strong>{t.input}</strong><pre>{displayToolValue(input)}</pre></div>
      {image ? !imagePending && <div className="turn-tool-detail-row">
        <strong>{t.output}</strong>
        <div className="turn-tool-image"><ImageReply key={image.jobId} sessionId={sessionId} job={image} busy={busy}/></div>
      </div> : <div className="turn-tool-detail-row">
        <strong>{t.output}</strong>
        {output!==undefined?<pre>{displayToolValue(output)}</pre>:<p>{t.empty}</p>}
      </div>}
    </div>}
  </details>
    {image&&imagePending&&<div className="turn-tool-image turn-tool-image-live" data-turn-image-live>
      <ImageReply key={image.jobId} sessionId={sessionId} job={image} busy={busy} presentationOnly/>
    </div>}
  </div>
}

export function TurnTrace({message,view,sessionId,streaming,hasResponse,busy}:{
  message:AssistantMessage;view:ReplyView;sessionId:string;streaming:boolean;hasResponse:boolean;busy:boolean
}) {
  const locale=useSettings(s=>s.locale)
  const t=labels[locale]
  const renderLabels=locale==='en-US' ? ['Write render card','Edit render card','Read render card','Check render card','Search render source'] :
    locale==='zh-TW' ? ['寫入渲染卡片','編輯渲染卡片','讀取渲染卡片','檢查渲染卡片','搜尋卡片程式碼'] :
      ['写入渲染卡片','编辑渲染卡片','读取渲染卡片','检查渲染卡片','搜索卡片代码']
  const renderIndex=(name:string)=>[WRITE_RENDER_TOOL,UPDATE_RENDER_TOOL,READ_RENDER_TOOL,CHECK_RENDER_TOOL,SEARCH_RENDER_TOOL]
    .indexOf(name===CREATE_RENDER_TOOL?WRITE_RENDER_TOOL:name)
  const agentLabels:Record<string,string>=locale==='en-US'?
    {shuheng_enter_plan:'Plan task',shuheng_submit_plan:'Review plan',shuheng_update_todo:'Update tasks',shuheng_browser:'Use browser'}:
    locale==='zh-TW'?{shuheng_enter_plan:'制定計畫',shuheng_submit_plan:'審查計畫',shuheng_update_todo:'更新進度',shuheng_browser:'使用瀏覽器'}:
    {shuheng_enter_plan:'制定计划',shuheng_submit_plan:'审查计划',shuheng_update_todo:'更新进度',shuheng_browser:'使用浏览器'}
  const toolName=(name:string)=> agentLabels[name]??(name===IMAGE_TOOL_NAME ?
    (locale==='en-US'?'Image tool':locale==='zh-TW'?'圖像工具':'图像工具') :
    name===SEARCH_TOOL_NAME ? t.search : name===SELECT_IMAGES_TOOL_NAME ?
    (locale==='en-US'?'Select final visuals':locale==='zh-TW'?'選擇交付內容':'选择交付内容') :
    name===PUBLIC_SYSTEM_PROMPT_TOOL_NAME ?
    (locale==='en-US'?'Get system prompt':locale==='zh-TW'?'取得系統提示詞':'获取系统提示词') :
    renderLabels[renderIndex(name)]??t.selection)
  const active=useRenderActivity(message.id)
  const entries=timeline(message,streaming,active)
  const latestWork=entries.at(-1)
  const workingThought=streaming && latestWork?.kind==='think' && latestWork.step.blocks.some(
    block=>block.startedAt!==undefined && block.endedAt===undefined && block.elapsedSeconds===undefined
  )
  const fakeView={...view,steps:[]}
  const chosenIds=message.imageSelectionByModel ? message.selectedImageIndices?.map(i=>i+1) : undefined
  const chosenVisuals=message.imageSelectionByModel ? message.deliveryRefs??(chosenIds?.length ? {ids:chosenIds} : undefined) : undefined
  // Public status and measured prose can show a header, but only actual
  // reasoning phases or tool records provide a disclosure body.
  if(entries.length===0 && !chosenVisuals) {
    const finalProse = hasResponse && !(streaming && message.responseStatusActive)
    const hasPublicStatus = message.responses && !!message.responseSummary?.trim()
    if(!hasPublicStatus && !(finalProse && message.processElapsedSeconds!==undefined)) return null
    return <ReplyArea unified message={message} view={fakeView} streaming={streaming} hasResponse={finalProse}/>
  }
  const rows:ReactNode[]=entries.map((entry,i)=>{
    if(entry.kind==='think') {
      const phaseActive=workingThought&&i===entries.length-1
      return <ReplyArea nested key={entry.key} message={message} view={{...fakeView,steps:[entry.step]}}
        streaming={phaseActive} hasResponse={!phaseActive}/>
    }
    if(entry.kind==='image'){
      const job=entry.job
      const {prompt,model,size,n,source,mask}=job.request
      return <OpenTool key={entry.key} kind="image" icon={source?"edit":"image"} type={source?t.edit:t.generation}
        state={job.state==='pending'?'busy':job.state==='complete'?'done':job.state}
        input={{prompt,model,size,count:n,...(source&&{source:true}),...(mask&&{mask:true})}}
        output={job.state==='pending'?undefined:{imageIds:entry.ids,...(job.error&&{error:job.error})}}
        image={job} sessionId={sessionId} busy={busy}/>
    }
    if(entry.kind==='render'){
      const trace=entry.trace
      const index=renderIndex(trace.name)
      const canceled=trace.output==='{"ok":false,"error":"cancelled"}'
      return <OpenTool key={entry.key} kind="render" icon={index===1?'edit':index===3?'select':index===4?'search':'browse'}
        type={toolName(trace.name)} state={canceled?'cancelled':trace.state} input={trace.input}
        output={trace.output||undefined} sessionId={sessionId} busy={busy}/>
    }
    const {call,answer}=entry
    const name=call.input.action==='search'?t.search:call.input.action==='open_page'?t.open:call.input.action==='find_in_page'?t.find:t.read
    let failed=false
    let result:unknown
    if(answer?.type==='web_search_tool_result'){
      failed=answer.content.some(it=>it.type==='web_search_tool_result_error')
      result=answer.content.map(it=>it.type==='web_search_result'?{title:it.title,url:it.url,snippet:it.snippet}: {error:it.error_code})
    }else if(answer?.type==='web_fetch_tool_result'){
      failed=answer.content.type!=='web_fetch_result'
      result=answer.content.type==='web_fetch_result'?{title:answer.content.content.title,url:answer.content.url}:{error:answer.content.error_code}
    }
    const icon=call.input.action==='read_link'?'link':call.input.action==='open_page'?'browse':'search'
    return <OpenTool key={entry.key} kind="web" icon={icon} type={name+' · '+(call.name==='magpie_web_search'?'Magpie':'DeepSeek')}
      state={answer?failed?'failed':'done':streaming?'busy':'unknown'} input={call.input} output={result} sessionId={sessionId} busy={busy}/>
  })
  if(chosenVisuals) rows.push(<OpenTool key="image-selection" kind="selection" icon="select"
    type={message.deliveryRefs ? (locale==='en-US'?'Select final visuals':locale==='zh-TW'?'選擇交付內容':'选择交付内容') : t.selection} state="done"
    input={chosenVisuals} output={chosenVisuals} sessionId={sessionId} busy={busy}/>)
  const isToolRow=(i:number)=>i===entries.length ? Boolean(chosenVisuals) : entries[i]?.kind==='web'||(entries[i]?.kind==='render' && entries[i].trace.state!=='busy')||(entries[i]?.kind==='image' && entries[i].job.state!=='pending')
  const assembled:ReactNode[]=[]
  for(let i=0;i<rows.length;){
    if(!isToolRow(i)){assembled.push(rows[i]);i++;continue}
    let end=i+1
    while(end<rows.length&&isToolRow(end))end++
    if(end-i===1)assembled.push(rows[i])
    else{
      const running=entries.slice(i,end).some(entry=>entry.kind==='image'?entry.job.state==='pending':entry.kind==='web'&&streaming&&!entry.answer)
      assembled.push(<details key={'tools-'+entries[i]?.key} className="turn-tool-group" data-turn-tool-group>
        <summary><span className="turn-tool-summary-content"><span className="turn-tool-chevron" aria-hidden="true"><IconChevronRightOutline14/></span>
          <span className="turn-tool-label">{running?t.runningGroup:t.group}</span><small>· {end-i} {t.times}</small>
        </span></summary>
        <div className="turn-tool-group-children">{rows.slice(i,end)}</div>
      </details>)
    }
    i=end
  }
  const imageInFlight = entries.findLast(entry=>entry.kind==='image' && entry.job.state==='pending')
  const pendingImage = imageInFlight?.kind==='image'
  const activeRender=active.at(-1)
  const actions=locale==='en-US' ? ['Writing render card','Editing card code','Reading card code','Checking render card','Searching card code','Getting system prompt','Selecting results'] :
    locale==='zh-TW' ? ['正在寫入渲染卡片','正在編輯卡片程式碼','正在讀取卡片程式碼','正在檢查渲染卡片','正在搜尋卡片程式碼','正在取得系統提示詞','正在選擇交付內容'] :
    ['正在写入渲染卡片','正在编辑卡片代码','正在读取卡片代码','正在检查渲染卡片','正在搜索卡片代码','正在获取系统提示词','正在选择交付内容']
  const action=activeRender && (agentLabels[activeRender.name] ? (locale==='en-US'?'':'正在')+agentLabels[activeRender.name] : activeRender.name===IMAGE_TOOL_NAME ? pendingImage&&imageInFlight.job.request.source?t.liveEdit:t.liveGenerate :
    activeRender.name===SEARCH_TOOL_NAME ? t.liveSearch : activeRender.name===PUBLIC_SYSTEM_PROMPT_TOOL_NAME ? actions[5] :
    activeRender.name===SELECT_IMAGES_TOOL_NAME ? actions[6] : actions[renderIndex(activeRender.name)])
  const liveStatus = action || (pendingImage ? imageInFlight.job.request.source ? t.liveEdit : t.liveGenerate :
    streaming && latestWork?.kind==='web' && !latestWork.answer
      ? latestWork.call.input.action==='search' ? t.liveSearch : t.liveBrowse
      : undefined)
  return <ReplyArea unified message={message} view={view}
    streaming={streaming || pendingImage} hasResponse={hasResponse && !liveStatus && !workingThought &&
      !(message.responses && streaming && message.responseStatusActive)}
    liveStatus={liveStatus} liveStatusTypewriter={Boolean(action)}>
    <div className="turn-trace turn-trace-inner" data-turn-trace>{assembled}</div>
  </ReplyArea>
}

export function OrderedImageDelivery({ids,message,sessionId,busy}:{
  ids:number[];message:AssistantMessage;sessionId:string;busy:boolean
}) {
  const all=imageBatches(message).flatMap(job=>job.images.map(asset=>({asset,job})))
  const group=ids.flatMap(id=>all[id-1]?[all[id-1]]:[])
  if(!group.length)return null
  const job=group.at(-1)!.job
  const images=group.map(item=>item.asset)
  const sameJob=group.length===job.images.length && group.every(({asset},i)=>asset===job.images[i])
  return <div data-final-images data-delivery-kind={job.request.source?'edited':'generated'}>
    <ImageReply sessionId={sessionId} busy={busy} presentationOnly={!sameJob}
      job={sameJob?job:{...job,state:'complete',images,request:{...job.request,n:images.length,size:undefined}}}/>
  </div>
}

export function deliveredImageSlots({message,streaming,sessionId,busy,locale}:{
  message:AssistantMessage;streaming:boolean;sessionId:string;busy:boolean;locale:keyof typeof labels
}):Record<string,ReactNode> {
  const markers={generated:'[shuheng:generated-images]',edited:'[shuheng:edited-images]'}
  const batches=imageBatches(message)
  const latest=[...batches].reverse().find(job=>job.images.length)
  const allowDelivery=!streaming&&message.status!=='pending'&&message.status!=='streaming'
  const sections:Record<string,ReactNode>={}
  if(!latest||!allowDelivery)return {[markers.generated]:null,[markers.edited]:null}
  const ids=message.selectedImageIndices
  const all=batches.flatMap(job=>job.images.map(asset=>({asset,job})))
  const picked=ids===undefined?latest.images.map(asset=>({asset,job:latest})):
    [...new Set(ids)].flatMap(i=>Number.isSafeInteger(i)&&all[i]?[all[i]]:[])
  const groups=new Map<'generated'|'edited',typeof picked>()
  for(const item of picked) {
    const kind=item.job.request.source?'edited':'generated'
    const group=groups.get(kind)
    if(group)group.push(item)
    else groups.set(kind,[item])
  }
  for(const [kind,group] of groups){
    const job=group.at(-1)!.job
    const sameJob=batches.length===1&&group.length===job.images.length&&group.every(({asset},i)=>asset===job.images[i])
    const images=group.map(item=>item.asset)
    const title=kind==='edited'?
      (locale==='zh-TW'?'編輯結果':locale==='en-US'?'Edited images':'编辑结果'):
      (locale==='zh-TW'?'生成圖':locale==='en-US'?'Generated images':'生成图')
    sections[markers[kind]]=<div data-final-images data-delivery-kind={kind}>
      {groups.size>1&&<div className="turn-delivery-label">{title}</div>}
      <ImageReply sessionId={sessionId} busy={busy} presentationOnly={!sameJob}
        job={sameJob?job:{...job,state:'complete',images,request:{...job.request,n:images.length,size:undefined}}}/>
    </div>
  }
  for(const key of Object.values(markers))if(!(key in sections))sections[key]=null
  return sections
}
