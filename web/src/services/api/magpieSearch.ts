// Magpie source: yetone/magpie/internal/gateway/search_mcp.go.
// The public tool returns JSON-RPC with one text result, and no billing record.
import { ApiError, API_ORIGIN, request } from './client.js'
import { clean, object, resultURL } from './deepSeekSearch.js'
import { readServerSentEvents } from './sse.js'
import type { NativeSearchGateway } from './nativeBridge.js'
import type { WebSearchResult } from './types.js'

export const extractMagpieEvidence = (value: unknown, question: string) => {
  const envelope=object(value), result=object(envelope?.result)
  const failed=envelope?.jsonrpc!=='2.0'||envelope?.id!==1||envelope?.error!==undefined||
    !Array.isArray(result?.content)||result?.isError===true
  const sources = new Map<string,WebSearchResult>()
  if (!failed && Array.isArray(result?.content)) {
    for (const content of result.content.slice(0,4)) {
      const block=object(content)
      if (block?.type!=='text'||typeof block.text!=='string') continue
      const lines=block.text.slice(0,80_000).split(/\r?\n/)
      for(let i=0;i<lines.length&&sources.size<8;i++) {
        const line=lines[i]!
        const row=/^\s*(?:-\s+|\d+[.)]\s+)(.+?)\s+[—–]\s+(https?:\/\/\S+)\s*$/.exec(line)
        if(!row) continue
        const url=resultURL(row[2])
        if(!url||sources.has(url)) continue
        const next=lines[i+1]?.trim()
        const snippet=next&&!/^(?:-\s+|\d+[.)]\s+|Sources:|https?:)/i.test(next)?clean(next,700):''
        sources.set(url,{type:'web_search_result',url,title:clean(row[1],200)||new URL(url).hostname,
          snippet,site_name:null,site_icon:null,encrypted_content:'',page_age:null})
      }
    }
  }
  return { provider:'magpie' as const,failed,sources:[...sources.values()],queries:[clean(question,200)].filter(Boolean) }
}

export const searchWithMagpie = async (question: string, signal: AbortSignal, target: NativeSearchGateway) => {
  if (!question.trim()) throw new ApiError('protocol', {key:'magpieSearchEmpty'})
  try {
    const response=await request(API_ORIGIN+'/anthropic/v1/messages',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({question:Array.from(question.trim()).slice(0,5000).join('')}),signal,
    },'magpieSearch',target)
    if (response.headers.get('Content-Type')?.includes('text/event-stream') && response.body) {
      // A Streamable HTTP server may deliver the response as SSE. No callback
      // methods are used or acted on; expect only the response to request #1.
      for await (const event of readServerSentEvents(response.body,signal)) {
        if (event.data.length>600_000) throw new ApiError('protocol',{key:'magpieSearchFailed'})
        const frame=object(JSON.parse(event.data))
        if (frame?.jsonrpc==='2.0'&&frame.id===1&&!frame.method) return extractMagpieEvidence(frame,question)
      }
      throw new ApiError('protocol',{key:'magpieSearchFailed'})
    }
    return extractMagpieEvidence(await response.json(),question)
  } catch (error) {
    if (signal.aborted) throw error
    throw new ApiError('network',{key:'magpieSearchFailed'},error instanceof ApiError?error.status:undefined)
  }
}
