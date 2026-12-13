import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
const requests = []
const encoder = new TextEncoder()
const emit = (event) => globalThis.window.seekDeckReceive(event)
globalThis.window = { addEventListener() {}, webkit: { messageHandlers: { seekDeck: { postMessage: async p => {
  requests.push(p)
  if (p.op === 'status') return { ready:true, mode:'custom', format:'completions', model:'mock-model', epoch:'test-epoch' }
  if (p.op === 'request' && p.route === '/anthropic/v1/messages') {
    setTimeout(() => {
      if (p.method === 'WAIT') return
      if (p.method === 'HTTP_ERROR') {
        emit({ type:'response', id:p.id, status:401, contentType:'application/json' })
        emit({ type:'data', id:p.id, data:Buffer.from('{"error":"unauthorized"}').toString('base64') })
      } else {
        emit({ type:'response', id:p.id, status:200, contentType:'text/event-stream' })
        emit({ type:'data', id:p.id, data:Buffer.from('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n').toString('base64') })
        emit({ type:'data', id:p.id, data:Buffer.from('data: {"choices":[{"finish_reason":"stop"}]}\n\n').toString('base64') })
      }
      emit({ type:'end', id:p.id })
    },0)
  }
  return true
} } } } }
if (!globalThis.crypto) globalThis.crypto = webcrypto
const {initNative, nativeFetch, useNativeProvider} = await import('../web/.check/adapters/api/nativeBridge.js')
const {compatibleBody,compatibleEvents} = await import('../web/.check/adapters/api/compatible.js')
const {readServerSentEvents} = await import('../web/.check/adapters/api/sse.js')
await initNative(() => {})
assert.equal(useNativeProvider.getState().status.model, 'mock-model')
const body = {model:'deepseek-flash', system:'test', messages:[
  {role:'latest_reminder',content:'private location'},
  {role:'user',content:[{type:'text',text:'one'},{type:'image',source:{type:'file',file_id:'private-id'}}]},
  {role:'assistant',content:[{type:'thinking',thinking:'private reasoning',signature:'private sig'},{type:'text',text:'two'}]},
  {role:'user',content:'three'}], tools:[{type:'deepseek_web_search'}], safety_check:{level:'high'}}
const messages = compatibleBody('messages',body)
assert.deepEqual(messages.messages,[{role:'user',content:'one'},{role:'assistant',content:'two'},{role:'user',content:'three'}])
assert.equal(messages.max_tokens,4096)
const responseBody = compatibleBody('responses',body)
assert.equal(responseBody.instructions,'test')
assert.deepEqual(responseBody.input,messages.messages)
assert.equal(compatibleBody('completions',body,undefined,'off').reasoning_effort,'none')
assert.equal(compatibleBody('completions',body,undefined,'off',true,false,'off').reasoning_effort,'off')
assert.equal(compatibleBody('responses',body,undefined,'off',true,false,'off').reasoning.effort,'off')
assert.equal(compatibleBody('messages',body,undefined,'off',true,false,'off').thinking.type,'disabled')
const oai = compatibleBody('completions',body)
assert.equal(oai.messages[0].role,'system')
for (const item of [messages,responseBody,oai]) assert(!JSON.stringify(item).includes('private'))
const signal = new AbortController().signal
const url='https://api.deepseek.com/anthropic/v1/messages'
const r = await nativeFetch(url,{method:'POST',headers:{Authorization:'Bearer must-not-bridge'},body:JSON.stringify(oai),signal})
assert.equal(r.headers.get('content-type'),'text/event-stream')
const a = []
for await (const ev of compatibleEvents('completions',r.body,signal,'model')) a.push(ev)
assert.equal(a.find(e=>e.type==='content_block_delta').delta.text,'你好')
assert.equal(a.at(-1).type,'message_stop')
assert.equal(requests.find(p=>p.op==='request').epoch,'test-epoch')
assert(!JSON.stringify(requests).includes('must-not-bridge'))
const denied = await nativeFetch(url,{method:'HTTP_ERROR'})
assert.equal(denied.status,401)
assert.deepEqual(await denied.json(),{error:'unauthorized'})
const controller = new AbortController()
const waiting = nativeFetch(url,{method:'WAIT',signal:controller.signal})
await new Promise(resolve=>setTimeout(resolve,0))
controller.abort()
await assert.rejects(waiting,{name:'AbortError'})
assert(requests.some(p=>p.op==='cancel'))
function events(...items) {
  return new ReadableStream({start(c){for(const x of items)c.enqueue(encoder.encode(x));c.close()}})
}
let responseEvents = []
for await (const ev of compatibleEvents('responses',events(
  'data: {"type":"response.created","response":{"id":"r1"}}\r\n\r\n',
  'data: {"type":"response.reasoning_summary_text.delta","delta":"think"}\n\n',
  'data: {"type":"response.output_text.delta","delta":"done"}\n\n',
  'data: {"type":"response.completed"}\n\n'),signal,'model')) responseEvents.push(ev)
assert.deepEqual(responseEvents.filter(e=>e.type==='response_summary').map(e=>e.summary),['think'])
assert.deepEqual(responseEvents.filter(e=>e.type==='content_block_delta').map(e=>e.delta.text),['done'])
assert.equal(responseEvents.at(-1).type,'message_stop')
const gptBody={...body,model:'relay:openai/gpt_6.3',thinking:{type:'disabled'}}
assert.deepEqual(compatibleBody('responses',gptBody).reasoning,{summary:'auto'})
assert.deepEqual(compatibleBody('responses',gptBody,undefined,'low').reasoning,{effort:'low',summary:'auto'})
assert.deepEqual(compatibleBody('responses',gptBody,undefined,'off').reasoning,{effort:'none'})
assert.equal(compatibleBody('responses',gptBody,undefined,undefined,false,false,'none',true).reasoning,undefined)
const skewedSummary=[]
const summaryFrames=[
  {type:'response.output_item.added',output_index:0,item:{id:'final',type:'message',phase:'final_answer'}},
  {type:'response.reasoning_text.delta',output_index:0,delta:'NEVER EXPOSE RAW'},
  {type:'response.reasoning_summary_part.added',output_index:0,item_id:'public',part:{type:'summary_text',text:'Public part one.'}},
  {type:'response.reasoning_summary_text.delta',item_id:'public',summary_index:1,delta:'Part two.'},
  {type:'response.output_text.delta',output_index:0,item_id:'final',delta:'Answer.'},
  {type:'response.reasoning_summary_text.done',item_id:'public',summary_index:0,text:'Late older part.'},
  {type:'response.reasoning_summary_text.done',item_id:'public',summary_index:1,text:'<br>'},
  {type:'response.completed',response:{output:[{type:'reasoning',id:'public',summary:[]}]}}
]
for await (const ev of compatibleEvents('responses',events(...summaryFrames.map(item=>'data: '+JSON.stringify(item)+'\n\n')),signal,'gpt-6.3'))skewedSummary.push(ev)
assert.deepEqual(skewedSummary.filter(e=>e.type==='response_summary').map(e=>e.summary),['Public part one.','Part two.'])
assert.deepEqual(skewedSummary.filter(e=>e.type==='content_block_delta').map(e=>e.delta.text),['Answer.'])
// A relay can finalize an older reasoning item *after* a new public
// status, then omit the newer item altogether in a sparse snapshot.
const reasoningItem=(id,text)=>({type:'reasoning',id,summary:[{type:'summary_text',text}]})
for(const indices of [[0,1],[undefined,undefined],[0,0]]){
  const [first,second]=indices
  const seen=[]
  const frames=[
    {type:'response.reasoning_summary_text.delta',item_id:'a',output_index:first,delta:'First.'},
    {type:'response.reasoning_summary_text.delta',item_id:'b',output_index:second,delta:'Recent.'},
    {type:'response.output_item.done',output_index:first,item:reasoningItem('a','Stale item done.')},
    {type:'response.reasoning_summary_text.done',item_id:'b',output_index:second,text:'Recent, corrected.'},
    {type:'response.completed',response:{output:[reasoningItem('a','Stale terminal.')]}}
  ]
  for await(const ev of compatibleEvents('responses',events(...frames.map(item=>'data: '+JSON.stringify(item)+'\n\n')),signal,'gpt-6.3'))
    if(ev.type==='response_summary')seen.push(ev.summary)
  assert.deepEqual(seen,['First.','Recent.','Recent, corrected.'])
}
// A long, newline-free public part must keep moving. Even if the
// opening fence rolls out of the buffer, its contents must stay hidden.
const rollingData=[
  'motion '.repeat(3000)+'A77', ' B90 ', '1 <', ' 2, true. x<', 'y. x<y and z. ',
  '\x60\x60\x60\x60', 'SECRET~~~moreSECRET\x60\x60\x60 SECRET', '\x60\x60\x60\x60 ', '\x60\x60', '\x60svg', 'SECRET'.repeat(4096),
  '\x60', '\x60\x60 visible <span', ' data-x="bad">C91</span>\u202e',
]
const rollingFrames=rollingData.map(delta=>({type:'response.reasoning_summary_text.delta',item_id:'long',delta}))
const rolling=[]
for await(const ev of compatibleEvents('responses',events(...rollingFrames.map(x=>'data: '+JSON.stringify(x)+'\n\n'),'data: [DONE]\n\n'),signal,'gpt-6.3'))
  if(ev.type==='response_summary')rolling.push(ev.summary)
assert.match(rolling[0],/A77$/)
assert.match(rolling[1],/B90$/)
assert.match(rolling.at(-1),/1 < 2, true\. x<y\. x<y and z\. visible C91$/)
assert.ok(rolling.every(s=>Array.from(s).length<=4096&&!/SECRET|<span|data-x|\u202e/.test(s)))
const unclassified=[]
for await (const ev of compatibleEvents('responses',events(
  'data: {"type":"response.output_text.delta","delta":"not a final answer"}\n\n',
  'data: [DONE]\n\n'),signal,'codex/gpt-6.2')) unclassified.push(ev)
assert.equal(unclassified.filter(e=>e.type==='content_block_delta').length,0)
const revisedCommentary=[]
for await (const ev of compatibleEvents('responses',events(
  'data: {"type":"response.output_text.delta","output_index":0,"delta":"draft progress"}\n\n',
  'data: {"type":"response.output_item.done","output_index":1,"item":{"id":"final","type":"message","phase":"final_answer","content":[{"type":"output_text","text":"the final"}]}}\n\n',
  'data: {"type":"response.completed","response":{"output":[{"id":"process","type":"message","phase":"commentary","content":[{"type":"output_text","text":"revised progress"}]},{"id":"final","type":"message","phase":"final_answer","content":[{"type":"output_text","text":"the final"}]}]}}\n\n'),signal,'codex/gpt-6.2')) revisedCommentary.push(ev)
assert.deepEqual(revisedCommentary.filter(e=>e.type==='content_block_delta').map(e=>e.delta.text),['the final'])
const phaseOnlyFinal=[]
for await (const ev of compatibleEvents('responses',events(
  'data: {"type":"response.output_text.delta","output_index":0,"delta":"A"}\n\n',
  'data: {"type":"response.output_text.delta","output_index":1,"delta":"draft progress"}\n\n',
  'data: {"type":"response.completed","response":{"output":[{"id":"a","type":"message","phase":"final_answer"},{"id":"process","type":"message","phase":"commentary","content":[{"type":"output_text","text":"revised progress"}]},{"id":"b","type":"message","phase":"final_answer","content":[{"type":"output_text","text":"B"}]}]}}\n\n'),signal,'codex/gpt-6.2')) phaseOnlyFinal.push(ev)
assert.deepEqual(phaseOnlyFinal.filter(e=>e.type==='content_block_delta').map(e=>e.delta.text),['A\n\nB'])
const reindexedPhaseOnly=[]
for await (const ev of compatibleEvents('responses',events(
  'data: {"type":"response.output_text.delta","output_index":0,"delta":"progress"}\n\n',
  'data: {"type":"response.output_text.delta","output_index":1,"delta":"A"}\n\n',
  'data: {"type":"response.output_text.delta","output_index":2,"delta":"B"}\n\n',
  'data: {"type":"response.completed","response":{"output":[{"id":"a","type":"message","phase":"final_answer"},{"id":"process","type":"message","phase":"commentary","content":[{"type":"output_text","text":"progress"}]},{"id":"b","type":"message","phase":"final_answer","content":[{"type":"output_text","text":"B"}]}]}}\n\n'),signal,'codex/gpt-6.2')) reindexedPhaseOnly.push(ev)
assert.deepEqual(reindexedPhaseOnly.filter(e=>e.type==='content_block_delta').map(e=>e.delta.text),['A\n\nB'])
let raw=[]
for await (const e of readServerSentEvents(events('event: message_stop\r\n','data: {"type":"message_stop"}\r\n\r\n'))) raw.push(e)
assert.equal(raw[0].event,'message_stop')
console.log('PASS: adapter requests x3, incremental SSE x3, error body, cancellation, key not serialized')
