import {create} from 'zustand'
import type {ClientFunctionTool} from '../api/types.js'
import { MAX_APP_TOOL_CALLS } from '../api/appToolLimits.js'
export const toolLimits = Array.from({length:MAX_APP_TOOL_CALLS}, (_, i)=>i+1)
const key='chat-demo:tool-limit'
const defaultLimit=4
const load=()=>{
  try {const n=Number(localStorage.getItem(key)); if(toolLimits.some(v=>v===n))return n} catch { /* storage unavailable */ }
  return defaultLimit
}
export const useToolLimit=create<{limit:number}>(()=>({limit:load()}))
export const setToolLimit=(limit:number)=>{
  if(!toolLimits.some(n=>n===limit))return
  useToolLimit.setState({limit})
  try{localStorage.setItem(key,String(limit))}catch { /* persists in memory */ }
}
export const SEARCH_TOOL_NAME='shuheng_web_search'
export const SEARCH_TOOL:ClientFunctionTool={
  name:SEARCH_TOOL_NAME,description:'Search the public web using the web search provider configured in this app. Call only when needed. Compose a short public query, not a copy of the user message. Omit private details and secrets. You may refine your next query based on returned sources.',
  input_schema:{type:'object',additionalProperties:false,required:['query'],properties:{query:{type:'string',minLength:1,maxLength:5000}}},
}
export const PUBLIC_SYSTEM_PROMPT_TOOL_NAME='shuheng_get_system_prompt'
export const PUBLIC_SYSTEM_PROMPT_TOOL:ClientFunctionTool={
  name:PUBLIC_SYSTEM_PROMPT_TOOL_NAME,
  description:'Read only the public base system prompt supplied by ShuHeng Chat. This does not retrieve provider-internal system messages, private instructions, or conversation data. Use only when useful to the current request.',
  input_schema:{type:'object',additionalProperties:false,properties:{}},
}
export const validPublicSystemPromptInput=(input:unknown):boolean=>
  typeof input==='object' && input!==null && !Array.isArray(input) && Object.keys(input).length===0
export const createToolBudget=(limit:number)=>{
  const maximum=limit===Infinity?Infinity:Number.isSafeInteger(limit) && limit>=1 ? Math.min(limit, MAX_APP_TOOL_CALLS) : defaultLimit
  let count=0
  const keys=new Set<string>()
  return {
    remaining:()=>Math.max(0,maximum-count),
    claim:(fingerprint?:string)=>{
      if(count>=maximum)return false
      // Every proposed invocation, including malformed or duplicate ones, is bounded.
      count++
      if(!fingerprint)return true
      if(keys.has(fingerprint))return false
      keys.add(fingerprint)
      return true
    },
  }
}
