import assert from 'node:assert/strict'
import { compatibleEvents } from '../web/.check/adapters/api/compatible.js'
const signal=new AbortController().signal
const events=(...text)=>new ReadableStream({start(controller){
 for(const chunk of text)controller.enqueue(new TextEncoder().encode(chunk))
 controller.close()
}})
// DeepSeek raw slots must not reserve the answer's indices. The relay can
// introduce a reasoning ID only with its latest combined snapshot.
const deepModel='opencode/deepseek-v4.1-flash'
const readReasoning=async (model,frames,magpie=true)=>{
 const seen=[]
 for await(const ev of compatibleEvents('responses',events(...frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n')),signal,model,magpie))seen.push(ev)
 return seen
}
const starts=xs=>xs.filter(e=>e.type==='content_block_start'&&e.content_block.type==='thinking').length
const generated=xs=>xs.filter(e=>e.type==='content_block_delta'&&e.delta.type==='text_delta').map(e=>e.delta.text).join('')
const allText=xs=>xs.reduce((s,e)=>e.type==='content_block_delta'&&e.delta.type==='thinking_delta'?s+e.delta.thinking:
  e.type==='content_block_delta'&&e.delta.type==='thinking_replace'?e.delta.thinking:s,'')
const rawMissingSlot=await readReasoning(deepModel,[
 {type:'response.created',response:{model:deepModel}},
 {type:'response.reasoning_text.delta',item_id:'reason',delta:'Reason first'},
 {type:'response.reasoning_text.delta',output_index:3,item_id:'reason',delta:' and'},
 {type:'response.reasoning_text.delta',output_index:3,delta:' same phase'},
 {type:'response.output_text.delta',item_id:'answer',output_index:0,delta:'ANSWER'},
 {type:'response.reasoning_text.done',item_id:'reason',text:'Corrected thought'},
 {type:'response.completed',response:{output:[]}},
],false)
assert.equal(starts(rawMissingSlot),1)
assert.equal(generated(rawMissingSlot),'ANSWER')
assert.equal(allText(rawMissingSlot),'Corrected thought')
const delayedId=await readReasoning(deepModel,[
 {type:'response.created',response:{model:deepModel}},
 {type:'response.reasoning_summary_text.delta',output_index:0,summary_index:0,delta:'FIRST'},
 {type:'response.reasoning_summary_text.delta',output_index:0,summary_index:1,delta:'SECOND'},
 {type:'response.output_item.done',output_index:0,item:{id:'reason',type:'reasoning',summary:[{type:'summary_text',text:'FIRSTSECOND'}]}},
 {type:'response.completed',response:{output:[]}},
])
assert.equal(starts(delayedId),1)
assert.equal(allText(delayedId),'FIRSTSECOND')
const lateGpt=await readReasoning(deepModel,[
 {type:'response.created',response:{}},
 {type:'response.reasoning_text.delta',output_index:0,delta:'NEVER EXPOSE RAW'},
 {type:'response.in_progress',response:{model:'gpt-6.3'}},
 {type:'response.reasoning_text.delta',output_index:0,delta:'NEVER EXPOSE RAW'},
 {type:'response.reasoning_summary_text.delta',output_index:0,delta:'Public status'},
 {type:'response.completed',response:{output:[]}},
])
assert.equal(starts(lateGpt),0)
assert.equal(lateGpt.filter(e=>e.type==='response_summary').at(-1).summary,'Public status')
const qwen='ollama/Qwen4-Flash'
const qwenRelay=await readReasoning(qwen,[
 {type:'response.created',response:{model:qwen}},
 {type:'response.reasoning_summary_text.delta',item_id:'qwen-reason',output_index:0,delta:'First Qwen line\\n'},
 {type:'response.reasoning_summary_text.delta',item_id:'qwen-reason',output_index:0,delta:'Second Qwen line'},
 {type:'response.output_item.done',output_index:0,item:{id:'qwen-reason',type:'reasoning',
   summary:[{type:'summary_text',text:'First Qwen line\\nSecond Qwen line'}]}},
 {type:'response.output_text.delta',item_id:'answer',output_index:1,delta:'QWEN ANSWER'},
 {type:'response.completed',response:{output:[]}},
])
assert.equal(starts(qwenRelay),1)
assert.equal(allText(qwenRelay),'First Qwen line\\nSecond Qwen line')
assert.equal(generated(qwenRelay),'QWEN ANSWER')
assert.equal(qwenRelay.filter(e=>e.type==='response_summary').length,0)
assert.equal(qwenRelay.find(e=>e.content_block?.type==='thinking').responsePlainThinking,true)
const qwenRaw=await readReasoning(qwen,[
 {type:'response.created',response:{model:'Qwen4-35B-A3B'}},
 {type:'response.reasoning_text.delta',item_id:'direct',output_index:0,delta:'Qwen raw'},
 {type:'response.completed',response:{output:[]}},
],false)
assert.equal(allText(qwenRaw),'Qwen raw')
const qwenAliasGpt=await readReasoning(qwen,[
 {type:'response.created',response:{}},
 {type:'response.reasoning_text.delta',output_index:0,delta:'NEVER EXPOSE UNVERIFIED RAW'},
 {type:'response.in_progress',response:{model:'gpt-6.3'}},
 {type:'response.reasoning_text.delta',output_index:0,delta:'NEVER EXPOSE GPT RAW'},
 {type:'response.reasoning_summary_text.delta',output_index:0,delta:'GPT public status'},
 {type:'response.completed',response:{output:[]}},
])
assert.equal(starts(qwenAliasGpt),0)
assert.equal(qwenAliasGpt.find(e=>e.type==='response_summary').summary,'GPT public status')
const unrelatedAlias=await readReasoning('ollama/not-qwen4-flash',[
 {type:'response.created',response:{model:'not-qwen4-flash'}},
 {type:'response.reasoning_summary_text.delta',output_index:0,delta:'Unclassified public status'},
 {type:'response.completed',response:{output:[]}},
])
assert.equal(starts(unrelatedAlias),0)
assert.equal(unrelatedAlias.find(e=>e.type==='response_summary').summary,'Unclassified public status')
console.log('PASS Ollama/Qwen4 Flash relay, direct 35B alias, raw privacy, and unknown-model guard')
console.log('PASS plaintext Responses identity, late snapshots, body isolation, and late GPT guard')
