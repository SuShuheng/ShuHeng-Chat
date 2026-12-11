import assert from 'node:assert/strict'
import { averageReplyPerformance, createReplyPerformance, replyEventText, validateReplyPerformance } from '../web/src/services/chat/performance.ts'

const delta={type:'content_block_delta',index:0,delta:{type:'text_delta',text:'a'}}
const thinking={type:'content_block_start',index:4,content_block:{type:'thinking',thinking:''}}
const search={type:'content_block_start',index:5,content_block:{type:'server_tool_use',name:'deepseek_web_search'}}
const usage=(output,extra={})=>({input_tokens:999,output_tokens:output,cache_creation_input_tokens:0,cache_read_input_tokens:0,...extra})

const measure=createReplyPerformance(100)
measure.event(thinking,undefined,250)
measure.event(delta,'',300)
measure.event({type:'message_start',message:{id:'headers'}},undefined,333)
assert.equal(measure.finish(undefined,true,false),undefined)
measure.event({type:'content_block_delta',index:4,delta:{type:'thinking_delta',thinking:'先'}},undefined,340)
measure.event(delta,'first',500)
measure.event(delta,'second',1000)
const known=measure.finish(usage(300,{billing_reasoning_tokens:40,output_tokens_details:{safety_tokens:10}}),true,true)
assert.equal(known.firstTokenMs,240)
assert.equal(known.decodeTokens,250)
assert.equal(known.decodeDurationMs,500)
assert.equal(known.decodeTokensPerSecond,500)
assert.equal(measure.finish(usage(300),true,true).decodeTokensPerSecond,undefined)
assert.equal(measure.finish(usage(300,{billing_reasoning_tokens:40}),true,false).decodeTokensPerSecond,undefined)
assert.equal(measure.finish(undefined,true,false,true),undefined)

const continuation=createReplyPerformance(1200,known,true)
continuation.event(delta,'continued',1300)
continuation.event(delta,'done',1400)
const merged=continuation.finish(usage(20),false,true)
assert.deepEqual(merged,{firstTokenMs:240,decodeTokensPerSecond:450,decodeTokens:270,decodeDurationMs:600})
assert.equal(continuation.finish(undefined,false,false).decodeTokensPerSecond,500)
const oldWithoutMetrics=createReplyPerformance(1200,undefined,true)
oldWithoutMetrics.event(delta,'new text following older answer',1250)
assert.equal(oldWithoutMetrics.finish(undefined,false,false),undefined)

const tool=createReplyPerformance(0)
tool.event(search,undefined,5)
tool.event(delta,'one',100)
tool.event(delta,'two',200)
assert.deepEqual(tool.finish(usage(30),false,true),{firstTokenMs:100})
const burst=createReplyPerformance(0)
burst.event(delta,'all in a packet',100)
assert.deepEqual(burst.finish(usage(30),false,true),{firstTokenMs:100})
assert.equal(validateReplyPerformance({firstTokenMs:-2,decodeTokensPerSecond:Infinity}),undefined)
assert.equal(validateReplyPerformance({decodeTokensPerSecond:4,decodeDurationMs:200,decodeTokens:20}).decodeTokensPerSecond,100)
assert.equal(validateReplyPerformance({firstTokenMs:0}).firstTokenMs,0)

const indexes=new Map([[0,0]])
assert.equal(replyEventText({blocks:[{type:'text',text:'',isTemplate:true}]},delta,indexes),undefined)
assert.equal(replyEventText({blocks:[{type:'text',text:''}]},delta,indexes),'a')
assert.equal(replyEventText({blocks:[{type:'thinking',thinking:''}]},delta,indexes),undefined)
assert.deepEqual(averageReplyPerformance([
  {role:'user'}, {role:'assistant'}, {role:'assistant',performance:known},
  {role:'assistant',performance:{firstTokenMs:187}}, {role:'assistant',performance:{decodeTokensPerSecond:100}},
]),{firstTokenMs:213.5,decodeTokensPerSecond:300,firstTextSamples:2,decodeSamples:2})
const toolFirst = createReplyPerformance(900)
toolFirst.event({type:'content_block_start',index:0,content_block:{type:'tool_use',input:{}}}, undefined, 910)
assert.equal(toolFirst.firstToken(),undefined)
toolFirst.event({type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:'{"q"'}},undefined,920)
assert.equal(toolFirst.firstToken(),20)
assert.equal(createReplyPerformance(undefined).firstToken(),undefined)
assert.equal(validateReplyPerformance({firstVisibleTextMs:999}),undefined)
console.log('PASS reply performance: request-to-first-content timing, reasoning/safety excluded, no fabricated streaming rate, continuation, archive validation and independent branch averages')
