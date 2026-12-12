import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const file = name => pathToFileURL(join(process.argv[2], 'services', 'chat', name + '.js')).href
const { contextUsageForMessages } = await import(file('contextUsage'))
const { getVisibleMessages } = await import(file('branches'))
const { normalizeBillingUsage } = await import(file('billingUsage'))
const call = (usage, purpose) => ({ mode: 'custom', model: 'fixture', usage, purpose })
const reply = (id, billing) => ({id, role: 'assistant', billing})
const context = (...calls) => contextUsageForMessages([reply('r', calls)])

const anthropic = normalizeBillingUsage('messages',{
  input_tokens: 160, cache_read_input_tokens: 100, cache_creation_input_tokens: 140,
  cache_creation: { ephemeral_5m_input_tokens: 90, ephemeral_1h_input_tokens: 50 }, output_tokens: 45,
})
assert.deepEqual(context(call(anthropic)), {total:445,cache:{hit:100,miss:300,rate:0.25}})
const openAI = normalizeBillingUsage('responses',{
  input_tokens: 100, output_tokens: 20, input_tokens_details: {cached_tokens:50,cache_write_tokens:30},
})
assert.deepEqual(context(call(openAI,'prompt-assistance')), {total:120,cache:{hit:50,miss:50,rate:0.5}})
const explicitZero = normalizeBillingUsage('completions',{
  prompt_tokens:100, completion_tokens:20, prompt_tokens_details:{cached_tokens:0},
})
assert.deepEqual(context(call(explicitZero)), {total:120,cache:{hit:0,miss:100,rate:0}})
const noInput = normalizeBillingUsage('completions',{
  prompt_tokens:0, completion_tokens:20, prompt_tokens_details:{cached_tokens:0},
})
assert.deepEqual(context(call(noInput)), {total:20,cache:{hit:0,miss:0,rate:undefined}})
const unreported = normalizeBillingUsage('responses',{input_tokens:45,output_tokens:1})
assert.deepEqual(context(call(openAI),call(unreported)), {total:46,cache:undefined})
assert.deepEqual(context(call(openAI),call(undefined)), {total:120,cache:undefined})
const gemini = normalizeBillingUsage('responses',{promptTokenCount:50,candidatesTokenCount:5})
assert.deepEqual(context(call(gemini)), {total:55,cache:undefined})
const geminiZero = normalizeBillingUsage('responses',{promptTokenCount:50,candidatesTokenCount:5,cachedContentTokenCount:0})
assert.deepEqual(context(call(geminiZero)), {total:55,cache:{hit:0,miss:50,rate:0}})
assert.deepEqual(context(call(openAI),...['title','search','image-edit','image-generation'].map(purpose=>call(anthropic,purpose))),
  {total:120,cache:{hit:50,miss:50,rate:0.5}})
assert.deepEqual(context(call(anthropic,'image-edit')), {cache:undefined})
assert.deepEqual(contextUsageForMessages(getVisibleMessages({rootMessageId:'prompt',messages:[
  {id:'prompt',role:'user',selectedChildId:'chosen'},
  reply('chosen',[call(openAI)]),
  reply('unselected',[call(anthropic)]),
]})), {total:120,cache:{hit:50,miss:50,rate:0.5}})
console.log('PASS latest selected-branch main request; actual zero vs missing; side calls ignored; normalized cache writes counted once')
