import { useState, type ReactNode } from 'react'
import { useSettings } from '../../services/settings.js'
import type { ServerToolUseBlock, WebFetchToolResultBlock, WebSearchToolResultBlock } from '../../services/api/types.js'
import { imageBatches, type ImageJob } from '../../services/chat/imageJobs.js'
import type { AssistantMessage, ResponseSummaryPhase } from '../../services/chat/types.js'
import type { ReplyView, ThinkingStep } from '../../services/chat/view.js'
import { IconBrowseOutline16, IconCheckOutline16, IconChevronRightOutline14, IconEditOutline16, IconLinkOutline16, IconSearchOutline16 } from '../base/icons.js'
import { Markdown } from '../markdown/Markdown.js'
import { ReplyArea } from './ReplyArea.js'
import { ImageReply } from './imageGeneration/ImageReply.js'
import './turnTrace.css'

type ToolOutput=WebFetchToolResultBlock|WebSearchToolResultBlock
type Line =
  | {key:string;kind:'think';step:ThinkingStep}
  | {key:string;kind:'summary';phase?:ResponseSummaryPhase}
  | {key:string;kind:'text';markdown:string}
  | {key:string;kind:'web';call:ServerToolUseBlock;answer?:ToolOutput}
  | {key:string;kind:'image';job:ImageJob;ids:number[]}
const labels = {
  'zh-CN': {search:'网络搜索',open:'打开网页',find:'页内查找',read:'读取链接',generation:'生成图片',edit:'编辑图片',liveSearch:'正在搜索网页',liveBrowse:'正在浏览网页',liveGenerate:'正在生成图像',liveEdit:'正在编辑图像',
    selection:'选择交付图片',group:'已调用工具',runningGroup:'正在调用工具',times:'次',input:'输入',output:'输出',busy:'进行中',done:'完成',failed:'失败',unknown:'未确认',empty:'暂无输出',images:'张图片'},
  'zh-TW': {search:'網路搜尋',open:'開啟網頁',find:'頁內查找',read:'讀取連結',generation:'生成圖片',edit:'編輯圖片',liveSearch:'正在搜尋網頁',liveBrowse:'正在瀏覽網頁',liveGenerate:'正在生成圖像',liveEdit:'正在編輯圖像',
    selection:'選擇交付圖片',group:'已呼叫工具',runningGroup:'正在呼叫工具',times:'次',input:'輸入',output:'輸出',busy:'進行中',done:'完成',failed:'失敗',unknown:'未確認',empty:'暫無輸出',images:'張圖片'},
  'en-US': {search:'Web search',open:'Open webpage',find:'Find in page',read:'Read link',generation:'Generate images',edit:'Edit image',liveSearch:'Searching the web',liveBrowse:'Browsing the web',liveGenerate:'Generating image',liveEdit:'Editing image',
    selection:'Select final images',group:'Tools used',runningGroup:'Calling tools',times:'calls',input:'Input',output:'Output',busy:'Running',done:'Completed',failed:'Failed',unknown:'Unconfirmed',empty:'No output yet',images:'images'},
} as const

export const expectsThinking=(message:AssistantMessage)=>
  message.effort ? message.effort!=='off' : !!message.thinking

function timeline(message:AssistantMessage,view:ReplyView,waiting:boolean):Line[] {
  const entries:Line[]=[]
  const output=new Map<string,ToolOutput>()
  const intro=new Map(view.steps.flatMap(step=>step.type==='text'?[[step.key,step.markdown] as const]:[]))
  let imageCount=0
  const jobs=imageBatches(message).map(job=> {
    const ids=job.images.map(()=>++imageCount)
    return {job,ids}
  })
  for(const b of message.blocks)if(b.type==='web_fetch_tool_result'||b.type==='web_search_tool_result')output.set(b.tool_use_id,b)
  let order=0
  const putImages=(at:number)=>{
    jobs.forEach(({job,ids},i)=>{
      if(job.traceOrder===at)entries.push({key:'image-'+i,kind:'image',job,ids})
    })
  }
  message.blocks.forEach((block,i)=>{
    if(block.type!=='text')putImages(order++)
    if(block.type==='thinking'&&!message.responses&&(block.thinking.trim() ||
        (waiting && block.startedAt!==undefined && block.endedAt===undefined && block.elapsedSeconds===undefined))) {
      // Deltas already accumulate in each block. Even adjacent blocks are
      // distinct phases; synced ones carry elapsedSeconds instead of endedAt.
      entries.push({key:'thought-'+i,kind:'think',step:{type:'thinking',key:'thought-'+i,blocks:[block]}})
    }else if(block.type==='server_tool_use'){
      entries.push({key:block.id,kind:'web',call:block,answer:output.get(block.id)})
    }else if(block.type==='text'){
      const markdown=intro.get('text-'+i)
      if(markdown)entries.push({key:'intro-'+i,kind:'text',markdown})
    }
  })
  putImages(order)
  for(const [i,{job,ids}] of jobs.entries()){
    if(job.traceOrder===undefined||job.traceOrder>order)entries.push({key:'image-'+i,kind:'image',job,ids})
  }
  if(message.responses && message.responseSummary) {
    // Historic/synced messages have only the last public status.
    const phases=message.responsePhases?.length ? message.responsePhases :
      [{summary:message.responseSummary,afterTools:entries.length,startedAt:message.createdAt}]
    let at=0, tools=0
    for(const [index,phase] of phases.entries()) {
      while(at<entries.length && tools<phase.afterTools) {
        const step=entries[at++]
        if(step.kind==='web'||step.kind==='image') { tools++ }
      }
      entries.splice(at++,0,{key:'summary-'+index,kind:'summary',phase})
    }
  }
  // Before the provider's first visible bytes, show a pending phase for
  // requests made with thinking enabled. Never synthesize a reply block.
  if(!entries.length && waiting && expectsThinking(message) && !message.blocks.length) {
    entries.push({key:message.responses?'summary-0':'thought-0',kind:'summary'})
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
  const brief=JSON.stringify(value)??''
  return brief.length<=80 ? brief : JSON.stringify(value,null,2)
}

function OpenTool({kind, icon, type, state, input, output, image, sessionId, busy}:{
  kind:'web'|'image'|'selection';icon:ToolIconName;type:string;state:string;input:unknown;output?:unknown;image?:ImageJob;sessionId:string;busy:boolean
}) {
  const [open,setOpen]=useState(false)
  const t=labels[useSettings(s=>s.locale)]
  const imagePending=image?.state==='pending'
  return <div className="turn-tool-row"><details className="turn-tool" data-turn-tool={kind} data-tool-state={state} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary><span className="turn-tool-summary-content">
      <span className="turn-tool-icon" aria-hidden="true"><ToolIcon name={icon}/></span>
      <span className="turn-tool-label" title={type}>{type}</span><small>· {t[state as 'done'|'failed'|'busy'|'unknown']}</small>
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
  const t=labels[useSettings(s=>s.locale)]
  const entries=timeline(message,view,streaming && !hasResponse)
  const fakeView={...view,steps:[]}
  if(!entries.length) { return null }
  const chosenIds=message.imageSelectionByModel ? message.selectedImageIndices?.map(i=>i+1) : undefined
  const rows:ReactNode[]=entries.map((entry,i)=>{
    if(entry.kind==='summary') {
      const phaseActive=streaming && entry.phase?.endedAt===undefined && i===entries.length-1 &&
        (!hasResponse || !!message.responseStatusActive)
      return <ReplyArea nested key={entry.key} message={message} view={fakeView}
        streaming={phaseActive} hasResponse={!phaseActive} summaryPhase={entry.phase} awaitingThought={!entry.phase}/>
    }
    if(entry.kind==='think') {
      const phaseActive=streaming&&i===entries.length-1&&!hasResponse
      return <ReplyArea nested key={entry.key} message={message} view={{...fakeView,steps:[entry.step]}}
        streaming={phaseActive} hasResponse={!phaseActive||hasResponse}/>
    }
    if(entry.kind==='text')return <Markdown key={entry.key} content={entry.markdown} loading={false}
      cacheKey={message.id+'-'+entry.key} disableLink={false} sources={view.sources}/>
    if(entry.kind==='image'){
      const job=entry.job
      const {prompt,model,size,n,source,mask}=job.request
      return <OpenTool key={entry.key} kind="image" icon={source?"edit":"image"} type={source?t.edit:t.generation}
        state={job.state==='pending'?'busy':job.state==='complete'?'done':job.state}
        input={{prompt,model,size,count:n,...(source&&{source:true}),...(mask&&{mask:true})}}
        output={job.state==='pending'?undefined:{imageIds:entry.ids,...(job.error&&{error:job.error})}}
        image={job} sessionId={sessionId} busy={busy}/>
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
  if(chosenIds) rows.push(<OpenTool key="image-selection" kind="selection" icon="select" type={t.selection} state="done"
    input={{ids:chosenIds}} output={{ids:chosenIds}} sessionId={sessionId} busy={busy}/>)
  const isToolRow=(i:number)=>i===entries.length ? Boolean(chosenIds) : entries[i]?.kind==='web'||(entries[i]?.kind==='image' && entries[i].job.state!=='pending')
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
  const latestWork = entries.findLast(entry=>entry.kind!=='text')
  const liveStatus = pendingImage ? imageInFlight.job.request.source ? t.liveEdit : t.liveGenerate :
    streaming && latestWork?.kind==='web' && !latestWork.answer
      ? latestWork.call.input.action==='search' ? t.liveSearch : t.liveBrowse
      : undefined
  return <ReplyArea unified message={message} view={view}
    streaming={streaming || pendingImage} hasResponse={hasResponse && !pendingImage &&
      !(message.responses && streaming && (message.responseStatusActive || liveStatus))}
    liveStatus={liveStatus}>
    <div className="turn-trace turn-trace-inner" data-turn-trace>{assembled}</div>
  </ReplyArea>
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
