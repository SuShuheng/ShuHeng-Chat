import assert from 'node:assert/strict'

// Rspack normally supplies the API origin; archive tests do not contact it.
globalThis.__API_ORIGIN__ = 'https://example.invalid'
const { getVisibleMessages, pathToMessage, revealMessage, sessionFamilyIds } = await import('../web/.check/family/src/services/chat/branches.js')
const { toSessionSummary } = await import('../web/.check/family/src/services/chat/types.js')
const { toSessionFile } = await import('../web/.check/family/src/services/chat/history/toArchive.js')
const { toLocalSession } = await import('../web/.check/family/src/services/chat/history/toLocal.js')
const { readSessionFile } = await import('../web/.check/family/src/services/chat/history/schema.js')

const now = Date.UTC(2026,11,8)
const user=(id,parentId,selectedChildId)=>({id,role:'user',createdAt:now,parentId,selectedChildId,content:'用户: '+id,files:[]})
const response=(id,parentId,selectedChildId)=>({id,role:'assistant',createdAt:now,parentId,selectedChildId,model:'deepseek-flash',status:'done',prefix:true,blocks:[{type:'text',text:'回答: '+id}]})
const root={
  id:'root',title:'主会话',createdAt:now,updatedAt:now,rootMessageId:'first',
  messages:[user('first',null,'answer1'),response('answer1','first'),
    response('answer2','first','second'),user('second','answer2','answer3'),response('answer3','second')],
}
assert.deepEqual(getVisibleMessages(root).map(x=>x.id),['first','answer1'])
assert.deepEqual(pathToMessage(root,'answer3').map(x=>x.id),['first','answer2','second','answer3'])
const revealed = revealMessage(root,'answer3')
assert.deepEqual(getVisibleMessages(revealed).map(x=>x.id),['first','answer2','second','answer3'])
assert.deepEqual(getVisibleMessages(root).map(x=>x.id),['first','answer1'])
assert.equal(revealMessage(root,'missing'),undefined)
const damaged={...root,messages:[user('loop','loop','loop')]}
assert.deepEqual(pathToMessage(damaged,'loop'),[])
const nested = Array.from({length:25000},(_,i)=>({id:`nested-${i}`,title:'nested',createdAt:now,updatedAt:now,
  ...(i>0&&{branch:{parentSessionId:`nested-${i-1}`,fromMessageId:'anchor'}})}))
assert.equal(sessionFamilyIds('nested-24999',nested).length,25000)
assert.deepEqual(sessionFamilyIds('orphan',[{...nested[1],id:'orphan'}]),['orphan'])
assert.equal(sessionFamilyIds('a',[
  {id:'a',branch:{parentSessionId:'b'}},{id:'b',branch:{parentSessionId:'a'}},
]).length,2)
const clone={
  id:'child',title:'分支会话',createdAt:now,updatedAt:now,rootMessageId:'first',
  messages:[user('first',null,'followup'),user('followup','first','ownAnswer'),response('ownAnswer','followup')],
  branch:{parentSessionId:'root',fromMessageId:'first',inheritedCount:1},
  modelBinding:{connectionId:'deepseek',modelId:'deepseek-flash',label:'DeepSeek Flash',contextLimit:1000000},
}
const summary=toSessionSummary(clone)
assert.deepEqual(summary.branch,clone.branch)
const restore = session => toLocalSession(readSessionFile(JSON.parse(JSON.stringify(toSessionFile(session,()=>null))))).session
const finished={phase:'done',version:3,items:[{title:'Prepare',accept:'Ready',state:'done',note:'Ready'}]}
const agent=restore({...clone,agentMode:true,messages:clone.messages.map(m=>m.role==='assistant'?{...m,agentPlan:finished}:m)})
assert.equal(agent.agentMode,true)
assert.deepEqual(agent.messages.at(-1).agentPlan,finished)
assert.equal(restore(root).agentMode,undefined)
const restored = restore(clone)
assert.deepEqual(restored.branch,clone.branch)
assert.deepEqual(JSON.parse(JSON.stringify(restored.modelBinding)),clone.modelBinding)
assert.deepEqual(getVisibleMessages(restored).map(x=>x.id),['first','followup','ownAnswer'])
assert.equal(restore(root).messages[0].id,restored.branch.fromMessageId)
const oldFile = toSessionFile(root,()=>null)
delete oldFile.shuheng_branch
delete oldFile.shuheng_model
oldFile.messages.forEach(msg=>delete msg.shuheng_message_key)
assert.deepEqual(getVisibleMessages(toLocalSession(readSessionFile(oldFile)).session).map(x=>x.id),['1','2'])
const withoutPrefix = {...clone,messages:clone.messages.slice(1)}
assert.throws(()=>toSessionFile(withoutPrefix,()=>null))
console.log('PASS 25,000 nested-session family, corrupt cycles/missing parents, hidden alternate navigation, branch anchors/model and old backup compatibility')

const { buildConversationGraph, renderRoundGraphFallback } = await import('../web/.check/family/src/components/details/conversationGraph.js')
const forGraph = buildConversationGraph([root,clone], 'root')
const asPairs = forGraph.nodes.map(node => [node.owner.id,node.prompt?.id,node.message?.id])
assert.deepEqual(asPairs,[
  ['root','first','answer1'],['root','first','answer2'],['root','second','answer3'],
  ['child','followup','ownAnswer'],
])
assert.equal(forGraph.nodes.filter(node=>node.kind==='round').length,4)
assert.equal(forGraph.nodes.at(-1).parent, forGraph.nodes[0].key)
assert(!forGraph.code.includes('用户:') && !forGraph.code.includes('回答:'),'User texts must stay outside Mermaid syntax')
const withPending = {
  ...root, messages:[...root.messages,user('third','answer3','answer4'),
    {...response('answer4','third'),status:'pending',blocks:[]}],
}
const next = buildConversationGraph([withPending,clone], 'root')
assert.equal(next.nodes.length,5)
assert.equal(next.nodes.find(node=>node.message?.id==='answer4').prompt.id,'third')
const many={
  ...root,messages:Array.from({length:2_410},(_,i)=>i%2
    ? response(`m${i}`,`m${i-1}`)
    : user(`m${i}`,i?`m${i-1}`:null)),
}
const large = buildConversationGraph([many],root.id)
assert.equal(large.drawNodes.length,1205)
assert.equal(large.code,'')
const svg=renderRoundGraphFallback(large.drawNodes)
assert.equal((svg.match(/class="node"/g)??[]).length,1205)
assert.equal((svg.match(/class="flowchart-link"/g)??[]).length,1204)
assert(!svg.includes('用户:') && !svg.includes('回答:'))
console.log('PASS one box per exchange including pending rounds, alternate/snapshot edges, inert multi-tier large graph with every round')
const {titleText}=await import('../web/.check/family/src/services/chat/turnTitleText.js')
const {nodePrimaryText,nodeLabel}=await import('../web/.check/family/src/components/details/conversationGraph.js')
assert.equal(titleText('标题：二轮👩‍💻甲乙丙丁戊己庚辛壬'),'二轮👩‍💻甲乙丙丁戊己庚')
assert.equal(titleText('   ---   '),'')
assert.equal(titleText('「语音识别」\n不应纳入第二行'),'语音识别')
const named={...clone,titleManuallySet:true,messages:clone.messages.map(message=>message.id==='followup'
  ? {...message,turnTitle:'永久轮次标签',content:'可以多写几个字作为原始正文'} : message)}
const restoredTitle=restore(named)
assert.equal(restoredTitle.titleManuallySet,true)
assert.equal(restoredTitle.messages.find(message=>message.id==='followup')?.turnTitle,'永久轮次标签')
const titledNode=buildConversationGraph([root,restoredTitle],root.id).nodes.find(node=>node.prompt?.id==='followup')
assert.equal(nodePrimaryText(titledNode,{input:'未命名'},false),'永久轮次标签')
assert.equal(nodeLabel({...titledNode,prompt:undefined},{input:'未命名'}),'未命名','missing prompts must never fall back to the answer')
assert.equal(nodeLabel(titledNode,{input:'未命名'}),'永久轮次标签','accessible name is title-only')
assert.equal(nodePrimaryText({...titledNode,prompt:{...titledNode.prompt,turnTitle:undefined}},{input:'未命名'},false),'可以多写几个字作为原')
console.log('PASS title sanitization, graph fallback length, immutable turn labels and locked title archive round trip')
