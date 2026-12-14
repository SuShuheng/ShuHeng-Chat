import {create} from 'zustand'
import type {CreateMessageRequest,MessageStreamEvent,MessageUsage} from '../api/types.js'

export type ComposerPhase = 'thinking'|'tool'|'body'
type PhaseSample = {phase:ComposerPhase; rate?:number}
type ComposerMetrics = {
  replyId:string
  context?:number
  estimated?:boolean
  latest?:PhaseSample
  settled?:true
  turnRate?:number
  rates:Partial<Record<ComposerPhase,number>>
}

const useMetrics = create<Record<string,ComposerMetrics>>(()=>({}))
export const useComposerMetrics = (id?:string) => useMetrics(s=>id?s[id]:undefined)
const publish = (sessionId:string, snapshot:ComposerMetrics) => useMetrics.setState(state=>{
  const next={...state}
  delete next[sessionId]
  next[sessionId]=snapshot
  const keys=Object.keys(next)
  for(const key of keys.slice(0,-32))delete next[key]
  return next
},true)

// A local estimate, not a bill or model tokenizer. Do not count base64 image
// bytes as text tokens. Count script/Latin spans differently from Han text.
function units(text:string) {
  const east=text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length??0
  const codePoints=[...text].length
  return east+(codePoints-east)/4
}
export function requestTextTokens(system:string,messages:CreateMessageRequest['messages'],tools:CreateMessageRequest['tools'],extra=''){
  let count=units(system)+units(extra)+(tools.length?units(JSON.stringify(tools)):0)
  for(const message of messages){
    count+=4
    if(typeof message.content==='string')count+=units(message.content)
    else for(const block of message.content)if(block.type==='text')count+=units(block.text)
  }
  return Math.ceil(count)
}
const reportedTotal = (usage:MessageUsage|undefined, includeOutput:boolean) => {
  if(!usage)return
  const counts=[usage.input_tokens,usage.cache_creation_input_tokens,usage.cache_read_input_tokens,
    ...(includeOutput?[usage.output_tokens]:[])]
  return counts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10_000_000)?counts.reduce((a,b)=>a+b,0):undefined
}

export function createComposerMeter(sessionId:string,replyId:string,onUpdate=publish){
  let snapshot:ComposerMetrics={replyId,rates:{}}
  let input:number|undefined
  let output=0
  let measuredTokens=0, measuredDuration=0
  type Sample={phase:ComposerPhase; index?:number; first:number; last:number; tokens:number; firstTokens:number}
  let current:Sample|undefined
  const emit = (patch:Partial<ComposerMetrics>) => {
    snapshot={...snapshot,...patch}
    onUpdate(sessionId,snapshot)
  }
  const estimate = () => input===undefined?undefined:Math.ceil(input+output)
  const boundary = () => {
    const sample=current
    if(!sample)return
    current=undefined
    // Use only time spent receiving this stage, excluding its first chunk
    // and all waiting outside the stage. Do not divide by a near-zero burst.
    const duration=sample.last-sample.first
    const rate=duration>=100&&sample.tokens>sample.firstTokens?(sample.tokens-sample.firstTokens)*1000/duration:undefined
    const rates={...snapshot.rates}
    if(rate!==undefined){
      rates[sample.phase]=rate
      measuredTokens+=sample.tokens-sample.firstTokens
      measuredDuration+=duration
    }
    else delete rates[sample.phase]
    emit({context:estimate(),estimated:true,latest:{phase:sample.phase,rate},rates})
  }
  const append = (phase:ComposerPhase,text:string,at:number,index?:number) => {
    if(!text)return
    if(current&&(phase!==current.phase || (index!==undefined&&current.index!==undefined&&index!==current.index)))boundary()
    if(!current&&!text.trim())return
    const tokens=units(text)
    output+=tokens
    if(current){
      current.last=at
      current.tokens+=tokens
    }else current={phase,index,first:at,last:at,tokens,firstTokens:tokens}
  }
  const result = (feedback:string) => {
    boundary()
    // Add only the next model-visible result. begin() replaces the
    // entire estimate for each subsequent request.
    output+=units(feedback)
    const context=estimate()
    if(context!==undefined)emit({context,estimated:true})
  }
  return {
    begin(estimatedInput:number){
      boundary()
      input=estimatedInput
      output=0
    },
    event(e:MessageStreamEvent, at:number){
      switch(e.type){
        case 'message_start': {
          const inputCount=reportedTotal(e.message.usage,false)
          if(inputCount!==undefined)input=inputCount
          break
        }
        case 'content_block_start': {
          const b=e.content_block
          if(b.type==='thinking'||b.type==='text'){
            if(current)boundary()
            append(b.type==='thinking'?'thinking':'body',b.type==='thinking'?b.thinking:b.text,at,e.index)
          }else if(b.type==='tool_use'||b.type==='server_tool_use'){
            if(current?.phase!=='tool'){
              boundary()
              // Some providers deliver complete input in one event. It
              // occupies context but cannot produce a measured rate.
              append('tool',JSON.stringify(b.input??{}),at,e.index)
            }
          }else if(b.type==='web_search_tool_result'||b.type==='web_fetch_tool_result'){
            result(JSON.stringify(b.content))
          }
          break
        }
        case 'content_block_delta': {
          const d=e.delta
          if(d.type==='thinking_delta')append('thinking',d.thinking,at,e.index)
          else if(d.type==='text_delta')append('body',d.text,at,e.index)
          else if(d.type==='input_json_delta')append('tool',d.partial_json,at,e.index)
          break
        }
        case 'tool_stream_progress':
          if(current?.phase!=='tool')boundary()
          if(e.argumentsDelta)append('tool',e.argumentsDelta,at)
          break
        case 'response_summary':
          // The public summary is not the model's hidden reasoning stream.
          if(e.active)boundary()
          break
        case 'content_block_stop':
          if(current?.index===e.index)boundary()
          break
        case 'message_delta': {
          boundary()
          const context=reportedTotal(e.usage,true)
          if(context!==undefined) {
            input=context
            output=0
            emit({context,estimated:false})
          }
          break
        }
        case 'message_stop': boundary(); break
      }
    },
    result,
    finish(complete:boolean){if(complete)boundary();else current=undefined},
    settleTurn(complete:boolean){
      if(!complete)return
      boundary()
      emit({settled:true,turnRate:measuredDuration>0?measuredTokens*1000/measuredDuration:undefined})
    },
  }
}
