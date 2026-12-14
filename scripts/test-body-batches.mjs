import assert from 'node:assert/strict'
import {compatibleEvents} from '../web/.check/adapters/api/compatible.js'

const model='codex/gpt-6.3-astra'
const content=(delta)=>({model,choices:[{delta:{content:delta}}]})
const reasoning=(delta)=>({model,choices:[{delta:{reasoning_content:delta}}]})
const stop={model,choices:[{delta:{},finish_reason:'stop'}]}
const summary=(delta,part=0)=>({type:'response.reasoning_summary_text.delta',output_index:0,
  item_id:'summary',summary_index:part,delta})
const message={id:'answer',type:'message',role:'assistant',phase:'final_answer'}
const start={type:'response.output_item.added',output_index:1,item:message}
const wire=(delta,part=0)=>({type:'response.output_text.delta',output_index:1,item_id:'answer',content_index:part,delta})
const done=(...texts)=>({type:'response.completed',response:{model,output:[{...message,
  content:texts.map(text=>({type:'output_text',text}))}]}})
const code='\x60\x60\x60html\n<p>Hello</p>\n\x60\x60\x60'
async function collect(format,frames){
  const body=new ReadableStream({start(controller){
    const encoder=new TextEncoder()
    for(const frame of frames)controller.enqueue(encoder.encode('data: '+JSON.stringify(frame)+'\n\n'))
    controller.close()
  }})
  let text=''
  const updates=[]
  const events=[]
  for await(const e of compatibleEvents(format,body,new AbortController().signal,model,true)){
    events.push(e)
    if(e.delta?.type==='text_replace')text=e.delta.text
    else if(e.delta?.type==='text_delta')text+=e.delta.text
    else continue
    updates.push(text)
  }
  return {text,updates,events}
}
for(const [name,format,frames,expected] of [
  ['Relay summary resumes, plain token splits unchanged','completions',
    [reasoning('Review A'),content('Before'),content('.'),reasoning('Review B'),content(code.slice(0,1)),content(code.slice(1)),stop],'Before.\n\n'+code],
  ['Existing paragraph breaks preserved','completions',
    [content('Before.\n'),reasoning('Review'),content('\n'+code),stop],'Before.\n\n'+code],
  ['No artificial breaks between ordinary deltas','completions',
    [reasoning('Review'),content('Hello'),content('World'),stop],'HelloWorld'],
  ['Responses summary interleaves in same part; terminal snapshot stays split','responses',
    [start,summary('First'),wire('Before.'),summary('Next',1),wire(code.slice(0,1)),wire(code.slice(1)),done('Before.'+code)],'Before.\n\n'+code],
  ['Responses first body arrives only as done before a final-only second batch','responses',
    [start,{type:'response.output_text.done',output_index:1,item_id:'answer',content_index:0,text:'Before.'},
      summary('Next'),done('Before.'+code)],'Before.\n\n'+code],
  ['Responses first body arrives only as done before a streamed second batch','responses',
    [start,{type:'response.output_text.done',output_index:1,item_id:'answer',content_index:0,text:'Before.'},
      summary('Next'),wire(code),done('Before.'+code)],'Before.\n\n'+code],
  ['Responses continuation delivered only in completed snapshot','responses',
    [start,wire('Before.'),summary('Next'),done('Before.'+code)],'Before.\n\n'+code],
  ['Responses completed summary and output_text.done deliver a new batch','responses',
    [start,wire('Before.'),{type:'response.reasoning_summary_text.done',output_index:0,item_id:'summary',summary_index:1,text:'Next'},
      {type:'response.output_text.done',output_index:1,item_id:'answer',content_index:0,text:'Before.'},
      {type:'response.output_text.done',output_index:1,item_id:'answer',content_index:0,text:'Before.'+code},done('Before.'+code)],'Before.\n\n'+code],
  ['A repeat of the previous streamed summary is not a new batch','responses',
    [start,summary('Same'),wire('Hello'),{type:'response.reasoning_summary_text.done',output_index:0,item_id:'summary',summary_index:0,text:'Same'},
      wire('World'),done('HelloWorld')],'HelloWorld'],
  ['Responses distinct parts; consolidated terminal snapshot stays split','responses',
    [start,wire('Before.'),wire(code,1),done('Before.'+code)],'Before.\n\n'+code],
  ['Responses distinct parts; keep existing paragraph breaks','responses',
    [start,wire('Before.\n'),wire('\n'+code,1),done('Before.\n','\n'+code)],'Before.\n\n'+code],
  ['Terminal snapshot that revises prose remains authoritative','responses',
    [start,wire('Before.'),summary('Next'),wire(code),done('Rewritten.')],'Rewritten.'],
]){
  const {text,updates,events}=await collect(format,frames)
  assert.equal(text,expected,name)
  if(expected.includes(code))assert(updates.includes(expected),'stream should render the correctly separated fence')
  assert(!events.some(e=>e.content_block?.type==='thinking'),'public summaries must not become plaintext reasoning')
  console.log('PASS '+name)
}
