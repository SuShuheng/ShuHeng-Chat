const assert=require('node:assert/strict')
const {stripTypeScriptTypes}=require('node:module')
const {mkdtemp,readFile,mkdir,writeFile,rm}=require('node:fs/promises')
const {tmpdir}=require('node:os')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

;(async()=>{
 const temp=await mkdtemp(path.join(tmpdir(),'seekdeck-render-unit-'))
 try{
  await writeFile(path.join(temp,'package.json'),'{"type":"module"}')
  const mods=[
    'chat/agentPlan','chat/agentLoop','chat/renderArtifacts','chat/previewNetwork','chat/imageSelection','chat/branches','chat/billingUsage',
    'api/appToolLimits','api/compatible','api/responseSummary','api/sse','chat/sync/protocol','chat/sync/engine',
    '../utils/id',
  ]
  for(const mod of mods){
   const content=await readFile(path.join(__dirname,'../web/src/services',mod+'.ts'),'utf8')
   const file=path.join(temp,'services',mod+'.js')
   await mkdir(path.dirname(file),{recursive:true})
   await writeFile(file,stripTypeScriptTypes(content,{mode:mod==='chat/sync/engine'?'transform':'strip'}))
  }
  await writeFile(path.join(temp,'services/api/nativeBridge.js'),'export function sendNativeMessage(){throw Error("No network authorization or bridge access is permitted")}')
  await writeFile(path.join(temp,'services/chat/preview-cdn-catalog.json'),await readFile(path.join(__dirname,'../web/src/services/chat/preview-cdn-catalog.json')))
  await writeFile(path.join(temp,'services/chat/db.js'),[
    'export const readSyncIndex=async()=>globalThis.legacyCardSync.index;',
    'export const loadSession=async()=>globalThis.legacyCardSync.local;',
    'export const applySyncRecord=async()=>{throw Error("Card-only sync conflict overwrote the local session")};',
    'export const stageSyncCommit=applySyncRecord, noteSyncCommit=applySyncRecord, loadLocalFile=applySyncRecord, lookupSyncFile=applySyncRecord;',
  ].join('\n'))
  await writeFile(path.join(temp,'services/chat/sync/transport.js'),[
    'export const unbase64=(value)=>new Uint8Array(Buffer.from(value,"base64"));',
    'export const base64=(value)=>Buffer.from(value).toString("base64");',
    'export const deserialize=(value)=>JSON.parse(new TextDecoder().decode(value));',
    'export const serialize=(value)=>new TextEncoder().encode(JSON.stringify(value));',
    'export const getObject=async (_dav,ref)=>serialize(globalThis.legacyCardSync.records[ref]);',
    'export const downloadAsset=async()=>{throw Error("Unexpected asset dependency")};',
    'export const uploadAsset=downloadAsset, putObject=downloadAsset;',
  ].join('\n'))
  const from=mod=>import(pathToFileURL(path.join(temp,'services',mod+'.js')))
  const {CREATE_RENDER_TOOL,WRITE_RENDER_TOOL,SEARCH_RENDER_TOOL,UPDATE_RENDER_TOOL,READ_RENDER_TOOL,CHECK_RENDER_TOOL,
    completeDeliveryRefs,requestedRenderCards,createRenderToolSession,replaceRenderSource,visibleRenders,decodeRevisions,decodeDeliveryRefs,
    deliveredRenderHistory,explicitlyRequestsSourceOnly,hasRenderDeliverableHint,traceRenderResult}=await from('chat/renderArtifacts')
  const {captureAppTool,completeToolInput,parseImageSelection}=await from('chat/imageSelection')
  const {getVisibleMessages,selectVersion}=await from('chat/branches')
  const {compatibleEvents}=await from('api/compatible')
  const {safeSession,parseRecord,sameConversationWithDifferentCards}=await from('chat/sync/protocol')
  const {checkPreviewCDNs}=await from('chat/previewNetwork')
  const directCDN=checkPreviewCDNs('html','<script src="HTTPS://cdn.jsdelivr.net/npm/demo@1.0.0/dist/main.js"></script>')
  assert.equal(directCDN.resources[0].status,'supported')
  const three='https://cdn.jsdelivr.net/npm/three@0.158.0/build/three.min.js'
  assert.equal(checkPreviewCDNs('html','<script src="'+three+'"></script>').resources[0].status,'bundled')
  assert.equal(checkPreviewCDNs('html','<script defer src="'+three+'"></script>').resources[0].status,'unsupported')
  assert.deepEqual(checkPreviewCDNs('html',('<script src="'+three+'"></script>').repeat(2)).resources.map(row=>row.status),['bundled','unsupported'])
  const cdn='<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>'
  assert.equal(checkPreviewCDNs('html',cdn).resources[0].status,'mirror')
  assert(checkPreviewCDNs('html',cdn).resources[0].mirrors.includes('cdn.jsdmirror.com'))
  assert.equal(checkPreviewCDNs('html',cdn.repeat(17)).status,'unresolved')
  assert.equal(checkPreviewCDNs('svg',cdn).resources[0].status,'unsupported')
  assert.equal(checkPreviewCDNs('html','<script>//TODO: Check</script>').status,'none_detected')
  assert.equal(checkPreviewCDNs('html','<script>script.src=target</script>').status,'unresolved')
  assert.equal(checkPreviewCDNs('html','<script>fetch("https://"+host+"/lib.js")</script>').status,'unresolved')
  const privateURL=checkPreviewCDNs('html','<img src="https://user:private@[::1]/asset?x=abc">')
  assert.equal(privateURL.resources[0].status,'unsupported')
  assert.equal(privateURL.resources[0].host,'[::1]')
  assert(!JSON.stringify(privateURL).includes('private')&&!JSON.stringify(privateURL).includes('abc'))
  const check=async (_,source)=>({syntax:{status:source.includes('MALFORMED')?'error':'passed'},launch:{status:'passed'}})
  const empty=new Map()
  // One-turn quota is based on committed declarations, not provider IDs,
  // malformed arguments or titles. Reproduce three different-size HTML drafts.
  for(const [prompt,count] of [
    ['一个 HTML、两个 SVG',3],['one HTML and two SVGs',3],['1 HTML + 2 SVG',3],['做一个有三张卡片的网页',1],['一个网页，里面有两张卡片',1],['Make a website with two SVGs',1],
    ['请制作两张独立的渲染卡片',2],['请制作3个HTML',3],['two separate webpages',2],['two websites with embedded SVG',2],
    ['一个网页和一个SVG动画',2],['an HTML and an SVG',2],['不要做两个网页，做一个页面',1],
    ['Make a page. Example: "two separate webpages"',1],
  ])assert.equal(requestedRenderCards(prompt),count,prompt)
  for(const [prompt,guide] of [
    ['一份HTML，一张蓝色SVG、一张绿色SVG','C1:html, C2:svg, C3:svg'],
    ['做HTML页面和两个SVG','C1:html, C2:svg, C3:svg'],
    ['一个 HTML、两个动画 SVG','C1:html, C2:svg, C3:svg'],
    ['做 2 个 SVG 和 HTML','C1:svg, C2:svg, C3:html'],
    ['做一個網頁與兩個動態 SVG','C1:html, C2:svg, C3:svg'],
    ['Make HTML and two animated SVGs','C1:html, C2:svg, C3:svg'],
    ['Two animated SVGs and a website','C1:svg, C2:svg, C3:html'],
    ['一個網頁內嵌兩個動態 SVG','C1:html'],
    ['一个含有两张动画SVG的网页','C1:html'],
    ['Make an HTML page with two animated SVGs','C1:html'],
  ])assert.equal(createRenderToolSession(check,()=>({}),prompt).slotGuide(),guide,prompt)
  let parsed=0
  const guarded=createRenderToolSession(async(k,s)=>{parsed++;return check(k,s)},()=>({status:'none_detected'}),'制作一个网页')
  const run=async(session,name,input,visible=empty)=>{
    const exec=await session.run(name,input,visible)
    if(exec.write)session.commitWrite(exec.write)
    session.observe(name,input,exec.result)
    return exec
  }
  assert.equal((await run(guarded,WRITE_RENDER_TOOL,{source:''})).result.ok,false)
  assert(!guarded.full())
  const doc=n=>({kind:'html',title:'Demo '+n,source:'<p>'+'.'.repeat(n-7)+'</p>'})
  const originalCall=await run(guarded,WRITE_RENDER_TOOL,doc(22530))
  assert(guarded.full()&&!guarded.tools().some(t=>t.name===WRITE_RENDER_TOOL))
  assert.equal(guarded.recoverableDrafts()[0].id,originalCall.result.id)
  for(const [name,n] of [[CREATE_RENDER_TOOL,26269],[WRITE_RENDER_TOOL,24456]]){
    const another=await run(guarded,name,doc(n))
    assert.equal(another.result.error,'card_already_reserved')
    assert.equal(another.result.id,originalCall.result.id)
    assert(!another.write)
  }
  assert(guarded.endTools())
  assert.equal(parsed,1)
  assert.equal(guarded.draftIDs().length,1)
  const fixed=createRenderToolSession(check,(_kind,source)=>({status:source.includes('MALFORMED')?'unsupported':'none_detected'}))
  const bad=await run(fixed,WRITE_RENDER_TOOL,{kind:'html',source:'<p>MALFORMED</p>'})
  assert.deepEqual(fixed.recoverableDrafts(),[])
  const fd=bad.result.id
  const replay=await run(fixed,CREATE_RENDER_TOOL,{kind:'html',source:'<p>MALFORMED</p>'})
  assert.equal(replay.result.id,fd)
  assert(!replay.write)
  assert.equal((await run(fixed,CHECK_RENDER_TOOL,{id:fd,mode:'both'})).result.error,'code_check_failed')
  assert(!fixed.endTools())
  const spot=(await run(fixed,SEARCH_RENDER_TOOL,{id:fd,query:'MALFORMED'})).result.matches[0].location
  assert.deepEqual(fixed.tools().find(t=>t.name===WRITE_RENDER_TOOL).input_schema.required,['id','location','source'])
  const correction=await run(fixed,UPDATE_RENDER_TOOL,{id:fd,changes:[{location:spot,replacement:'fixed'}]})
  assert.equal(correction.write.next.id,fd)
  assert.equal(correction.write.next.source,'<p>fixed</p>')
  const repaired=new Map([[fd,correction.write.next]])
  assert.equal((await run(fixed,CHECK_RENDER_TOOL,{id:fd,mode:'cdn'},repaired)).result.cdn.status,'none_detected')
  assert.equal((await run(fixed,WRITE_RENDER_TOOL,doc(20),repaired)).result.error,'card_already_reserved')
  assert(!fixed.endTools())
  const secondSpot=(await run(fixed,SEARCH_RENDER_TOOL,{id:fd,query:'fixed'},repaired)).result.matches[0].location
  const replace=await run(fixed,WRITE_RENDER_TOOL,{id:fd,source:'<p>another</p>',location:secondSpot},repaired)
  assert.equal(replace.write.next.id,fd)
  assert.equal(replace.write.current.id,fd)
  assert(!fixed.endTools())
  const multi=createRenderToolSession(check,()=>({status:'none_detected'}),'一个 HTML、两个 SVG')
  const svg={kind:'svg',source:'<svg/>'}
  const s1=await run(multi,WRITE_RENDER_TOOL,{...svg,slot:'C2'})
  const s2=await run(multi,WRITE_RENDER_TOOL,{...svg,slot:'C3'})
  assert.notEqual(s1.result.id,s2.result.id)
  const repeat=await run(multi,WRITE_RENDER_TOOL,{...svg,slot:'C2'})
  assert(!repeat.write&&repeat.result.id===s1.result.id)
  assert(!(await run(multi,WRITE_RENDER_TOOL,{...svg,slot:'C1'})).write)
  assert((await run(multi,WRITE_RENDER_TOOL,{...doc(26),slot:'C1'})).write)
  const {ENTER,SUBMIT,UPDATE,planStep,decodePlan,stopPlan}=await from('chat/agentPlan')
  const {createAgentJournal,isLeakedToolFrame}=await from('chat/agentLoop')
  const journal=createAgentJournal(),evidence=journal.evidence
  const toolsSet=new Set([WRITE_RENDER_TOOL,CHECK_RENDER_TOOL,'shuheng_browser','shuheng_image'])
  const step=(p,name,args)=>planStep(p,name,args,toolsSet,evidence)
  const draft=step(undefined,ENTER,{}).plan
  assert.equal(draft.phase,'planning')
  const w={title:'Write',accept:'Saved',tool:WRITE_RENDER_TOOL,target:'C1',kind:'html'}
  const submission={reviewed:true,version:1,items:[w,{title:'Read',accept:'Ready'}]}
  assert(!step(draft,SUBMIT,{...submission,reviewed:false}).plan)
  assert(!step(draft,SUBMIT,{...submission,items:[{...w,tool:'rm'}]}).plan)
  const active=step(draft,SUBMIT,submission).plan
  const change={item:1,version:2,outcome:'done',note:'saved'}
  assert.equal(step(active,UPDATE,change).result.error,'missing_successful_tool_result')
  const record=(name,args,result)=>{journal.begin({name,id:'call'},args);journal.record(result)}
  record(WRITE_RENDER_TOOL,{},s1.result)
  assert(!step(active,UPDATE,change).plan,'wrong card or type cannot satisfy write')
  record(WRITE_RENDER_TOOL,{},originalCall.result)
  assert(!step(active,UPDATE,{...change,item:2}).plan)
  const next=step(active,UPDATE,change).plan
  assert(!step(next,UPDATE,change).plan)
  assert.deepEqual(decodePlan(stopPlan(next)),stopPlan(next))
  assert.equal(step(next,UPDATE,{...change,item:2,version:3,outcome:'blocked'}).plan.phase,'done')
  const syncedAgent={id:'agent321',createdAt:1,updatedAt:2,agentMode:true,title:'A',
    messages:[{role:'assistant',id:'agent123',blocks:[],createdAt:1,status:'stopped',agentPlan:stopPlan(next)}]}
  const wire={version:1,session:safeSession(syncedAgent),files:{}}
  assert.equal(parseRecord(wire,syncedAgent.id).session.agentMode,true)
  assert.throws(()=>parseRecord({...wire,session:{...syncedAgent,agentMode:'agent'}},syncedAgent.id))
  assert.throws(()=>parseRecord({...wire,session:{...syncedAgent,messages:[{...syncedAgent.messages[0],agentPlan:{phase:'done'}}]}},syncedAgent.id))
  {
  const pending=item=>step(draft,SUBMIT,{...submission,items:[{title:'Task',accept:'Proof',...item}]}).plan
  const browser='shuheng_browser',id=originalCall.result.id
  assert(!pending({tool:browser}))
  const click=pending({tool:browser,action:'click',target:'C1'})
  for(const action of ['list','read','open']){
    record(browser,{action},{ok:true,page:id})
    assert(!step(click,UPDATE,change).plan,'read/list/open cannot satisfy click')
  }
  record(browser,{action:'click'},{ok:true,page:s1.result.id})
  assert(!step(click,UPDATE,change).plan,'wrong browser target')
  record(browser,{action:'click'},{ok:true,page:id})
  assert(step(click,UPDATE,change).plan)
  const verify=pending({tool:CHECK_RENDER_TOOL,target:'C1',kind:'html'})
  const verified={ok:true,id,check:await check('html','<div/>'),cdn:{status:'supported'}}
  for(const row of [{id:s1.result.id},{check:undefined},{cdn:undefined},{cdn:{status:'unsupported'}},{cdn:{status:'unresolved'}},{fragment:true},{check:{syntax:{status:'passed'},launch:{status:'skipped'}}}]){
    record(CHECK_RENDER_TOOL,{id},{...verified,...row})
    assert(!step(verify,UPDATE,change).plan,'wrong card or incomplete checks must not pass')
  }
  record(CHECK_RENDER_TOOL,{id},verified)
  assert(step(verify,UPDATE,change).plan)
  record(UPDATE_RENDER_TOOL,{id},{ok:true,id})
  assert(!step(verify,UPDATE,change).plan,'editing invalidates a previous check')
  const edit=pending({tool:'shuheng_image',action:'edit'})
  record('shuheng_image',{action:'generate'},{ok:true})
  assert(!step(edit,UPDATE,change).plan)
  }
  const unknown=createAgentJournal()
  const visit=(id,action,page)=>unknown.begin({name:'shuheng_browser',id},{action,page})
  visit('a','click','A')
  unknown.record({ok:false,error:'browser_timeout_do_not_replay'})
  assert.equal(unknown.take().length,1)
  visit('b','input','A')
  assert.equal(unknown.replayBlocked(),true)
  visit('c','read','A')
  assert.equal(unknown.replayBlocked(),false)
  visit('d','click','B')
  assert.equal(unknown.replayBlocked(),false)
  assert.deepEqual(unknown.receipts(),[])
  const opaque='render_'+'a'.repeat(32)
  visit('e','read',opaque)
  unknown.record({ok:true,page:opaque,visible:'transient page text'})
  assert.equal(unknown.take()[0].result.visible,'transient page text')
  assert.deepEqual(unknown.receipts(),[],'browser receipts are not system instructions')
  const update=item=>{
    unknown.begin({name:'shuheng_update_todo',id:'u'+item},{item,outcome:'done',note:'fact '+item})
    unknown.record({ok:true})
    return unknown.take().at(-1).result
  }
  update(1)
  const other='reader-'+'b'.repeat(64)
  visit('e2','read',other)
  unknown.record({ok:true,page:other,visible:'another private page'})
  unknown.take()
  const combined=update(2).turnData
  assert.deepEqual(combined.steps.map(s=>s.note),['fact 1','fact 2'])
  assert.deepEqual(combined.pages.map(p=>p.page),[opaque,other])
  assert(combined.untrusted&&!JSON.stringify(combined).includes('private page'))
  assert(!JSON.stringify(unknown.receipts()).includes('fact'))
  unknown.revokeBrowser()
  assert.equal(update(3).turnData,undefined,'revocation also drops a late conclusion')
  visit('f','read',opaque)
  unknown.record({ok:true,page:opaque,visible:'sensitive'})
  assert.deepEqual(unknown.take(false)[0].result,{ok:false,error:'browser_access_changed'})
  const log=createAgentJournal()
  for(let i=0;i<40;i++){
    log.begin({name:'shuheng_web_search',id:'s'+i},{query:'q'+i})
    log.record({ok:true})
    assert.equal(log.endBatch(),false)
    assert.equal(log.take()[0].id,'s'+i)
  }
  for(let i=0;i<3;i++){
    log.begin({name:'shuheng_web_search',id:'s'+i},{query:'q'})
    log.record({ok:false,error:'unavailable'})
    assert.equal(log.endBatch(),i===2)
    log.take()
  }
  const batch=createRenderToolSession(check,()=>({status:'none_detected'}),'请做两个网页')
  const first=await run(batch,WRITE_RENDER_TOOL,doc(22))
  const second=await run(batch,CREATE_RENDER_TOOL,doc(23))
  assert(first.write&&second.write&&first.result.id!==second.result.id)
  assert.equal((await run(batch,WRITE_RENDER_TOOL,doc(24))).result.error,'card_already_reserved')
  assert.equal(batch.draftIDs().length,2)
  const checkedSession=createRenderToolSession(check,()=>({status:'none_detected'}))
  const accepted=await run(checkedSession,WRITE_RENDER_TOOL,doc(32))
  const sameID=accepted.result.id
  const verified=await run(checkedSession,CHECK_RENDER_TOOL,{id:sameID,mode:'both'})
  const delivered=new Map([[sameID,verified.write.next]])
  assert(!checkedSession.endTools())
  const again=await run(checkedSession,CREATE_RENDER_TOOL,doc(32),delivered)
  assert(again.result.unchanged&&!again.write&&!checkedSession.endTools())
  await run(checkedSession,CHECK_RENDER_TOOL,{id:sameID,mode:'both'},delivered)
  assert(checkedSession.endTools(),'even alternating Write/Check no-ops must be bounded')
  const tools=createRenderToolSession(check,()=>({status:'none_detected'}),'two separate cards')
  const created=await tools.run(WRITE_RENDER_TOOL,{kind:'html',source:'<p>Original</p>'},empty)
  assert(created.result.ok&&created.result.draft)
  assert.equal(created.write.draft,true)
  tools.commitWrite(created.write)
  const id=created.result.id
  const onlyCdn=await tools.run(CHECK_RENDER_TOOL,{id,mode:'cdn'},empty)
  assert(onlyCdn.result.ok&&onlyCdn.result.draft&&!onlyCdn.write)
  const checked=await tools.run(CHECK_RENDER_TOOL,{id,mode:'both'},empty)
  assert(checked.result.ok&&checked.write&&!checked.write.draft&&!checked.result.source)
  const original=checked.write.next
  tools.commitWrite(checked.write)
  const head=[{id:'a',role:'assistant',renderRevisions:[original],selectedChildId:'b'}]
  const range=visibleRenders(head)
  const found=await tools.run(SEARCH_RENDER_TOOL,{id,query:'Original'},range)
  const location=found.result.matches[0].location
  assert.equal(found.result.matches[0].line,1)
  assert(!traceRenderResult(found.result).includes('Original')&&!traceRenderResult(found.result).includes(location))
  const invalid=await tools.run(UPDATE_RENDER_TOOL,{id,changes:[{location:'00000000000000000000000000000000',replacement:'bad'}]},range)
  assert.equal(invalid.result.error,'target_changed')
  const overlap=await tools.run(UPDATE_RENDER_TOOL,{id,changes:[{location,replacement:'X'},{location,replacement:'Y'}]},range)
  assert.equal(overlap.result.error,'overlapping_targets')
  const rejected=await tools.run(UPDATE_RENDER_TOOL,{id,changes:[{location,replacement:'MALFORMED'}]},range)
  assert.equal(rejected.result.error,'code_check_failed')
  assert.equal(rejected.write,undefined)
  assert.equal(range.get(id).source,'<p>Original</p>')
  const edit=await tools.run(UPDATE_RENDER_TOOL,{id,changes:[{location,replacement:'Edited'}]},range)
  assert.equal(edit.write.next.revision,1,'existing wire field is not a new card revision')
  assert.equal(edit.write.next.id,id)
  assert(!('revision' in edit.result))
  const legacyNext={...original,revision:2,source:'<p>Legacy edited</p>'}
  const legacyCard=[...head,{id:'b',parentId:'a',role:'assistant',renderRevisions:[legacyNext]}]
  assert.equal(visibleRenders(legacyCard).get(id).source,legacyNext.source)
  assert.equal(visibleRenders(legacyCard.slice(1)).size,0)
  const session={rootMessageId:'a',messages:[...legacyCard,{id:'c',parentId:'a',role:'assistant'}]}
  const replaced={...session,messages:session.messages.map(m=>replaceRenderSource(m,original,edit.write.next))}
  const modernTrace=[{name:WRITE_RENDER_TOOL,order:0,input:'{}',output:'{}',state:'done'},
    {name:SEARCH_RENDER_TOOL,order:0,input:'{}',output:'{}',state:'done'},
    {name:'shuheng_get_system_prompt',order:0,input:'{}',output:'{}',state:'done'}]
  const olderShape=safeSession({...replaced,messages:replaced.messages.map(m=>m.id==='a'?{...m,appToolTrace:modernTrace}:m)})
  assert.deepEqual(olderShape.messages[0].renderTrace.map(r=>r.name),[CREATE_RENDER_TOOL,READ_RENDER_TOOL])
  assert.deepEqual(olderShape.messages[0].appToolTrace,modernTrace)
  const main=visibleRenders(getVisibleMessages(replaced))
  const sibling=visibleRenders(getVisibleMessages(selectVersion(replaced,'c')))
  assert.equal(main.get(id).source,'<p>Edited</p>')
  assert.equal(sibling.get(id).source,'<p>Edited</p>')
  assert.equal(replaced.messages.filter(m=>m.renderRevisions?.length).length,1)
  assert(sameConversationWithDifferentCards(session,replaced))
  assert(!sameConversationWithDifferentCards(session,{...replaced,messages:replaced.messages.slice(1)}))
  const stale=await tools.run(UPDATE_RENDER_TOOL,{id,changes:[{location,replacement:'stale'}]},main)
  assert.equal(stale.result.error,'target_changed')
  tools.commitWrite(edit.write)
  assert.equal((await tools.run(READ_RENDER_TOOL,{id},empty)).result.error,'artifact_not_found_in_visible_branch')
  const packed=JSON.parse(JSON.stringify(edit.write.next))
  assert.deepEqual(decodeRevisions([packed]),[edit.write.next])
  const syncSession={...replaced,id:'fixture',title:'Render check',createdAt:4,updatedAt:5,messages:replaced.messages.map(
   row=>({...row,blocks:[],status:'done',createdAt:4,artifactTools:true,deliveryRefs:[{kind:'render',id}]}))}
  const synced=parseRecord(JSON.parse(JSON.stringify({version:1,session:safeSession(syncSession),files:{}})),'fixture')
  assert.equal(visibleRenders(getVisibleMessages(synced.session)).get(id).source,edit.write.next.source)
  const stateRef='obj-'+('1'.repeat(64)),previousRef='obj-'+('0'.repeat(64))
  const localCard=structuredClone(syncSession),remoteCard=structuredClone(syncSession)
  localCard.messages[0].renderRevisions[0].source='<p>A only</p>'
  remoteCard.messages[0].renderRevisions[0].source='<p>B only</p>'
  globalThis.legacyCardSync={
   local:localCard, records:{[stateRef]:{version:1,session:safeSession(remoteCard),files:{}}},
   index:{marks:[{id:'fixture',stamp:'local'}],bases:[{id:'fixture',stamp:'old',remote:previousRef}],summaries:[{id:'fixture'}]},
  }
  const {ChatSyncEngine}=await from('chat/sync/engine')
  const conflict=new ChatSyncEngine('fixture',{
   get:async()=>({code:200,etag:'remote-version',body:Buffer.from(JSON.stringify({version:1,revision:7,records:{fixture:stateRef}})).toString('base64')}),
   put:async()=>{throw Error('legacy card conflict must not publish')}
  },{keepGoing:()=>true,canApply:()=>true,transfer(){},commit(){},changed:async()=>{},recover:async()=>{}})
  assert.deepEqual(await conflict.run(),{partial:true,cardConflict:true})
  assert.equal(localCard.messages[0].renderRevisions[0].source,'<p>A only</p>')
  delete globalThis.legacyCardSync
  const corrupted=JSON.parse(JSON.stringify(synced))
  corrupted.session.messages[0].renderRevisions[0].revision='1'
  assert.throws(()=>parseRecord(corrupted,'fixture'),/dav-format/)
  assert.equal(decodeRevisions([{...packed,source:'',revision:-1}]),undefined)
  const drawingDraft=await tools.run(WRITE_RENDER_TOOL,{kind:'svg',source:'<svg/>'},main)
  tools.commitWrite(drawingDraft.write)
  const drawing=(await tools.run(CHECK_RENDER_TOOL,{id:drawingDraft.result.id},main)).write.next
  const both=visibleRenders([...replaced.messages,{role:'assistant',renderRevisions:[drawing]}])
  const giant={...original,source:('abc'.repeat(4000)+'😀needle\n').repeat(4)}
  const big=new Map([[id,giant]])
  const searchPage=await tools.run(SEARCH_RENDER_TOOL,{id,query:'needle',startLine:3,endLine:3},big)
  assert.equal(searchPage.result.matches.length,1)
  assert.equal(searchPage.result.matches[0].line,3)
  const nearby=await tools.run(READ_RENDER_TOOL,{id,location:searchPage.result.matches[0].location},big)
  assert(nearby.result.source.includes('😀needle')&&nearby.result.source.length<4000)
  let offset=0,whole=''
  do{
   const page=(await tools.run(READ_RENDER_TOOL,{id,mode:'full',offset},big)).result
   assert(page.source.length<=6144)
   whole+=page.source
   offset=page.nextOffset
  }while(offset!==undefined)
  assert.equal(whole,giant.source)
  const reversed={role:'assistant',deliveryRefs:[{kind:'render',id:drawing.id},{kind:'image',id:1},{kind:'render',id:original.id}]}
  const marker=deliveredRenderHistory(reversed,both)
  assert(marker.indexOf(drawing.id)<marker.indexOf(original.id)&&marker.includes('"card":2,"position":3')&&!marker.includes('<p>'))
  assert(!marker.includes('revision'))
  const picked=[{kind:'image',id:1},{kind:'render',id:original.id},{kind:'image_group',ids:[3,2]}]
  assert.deepEqual(parseImageSelection({items:picked,answer:'Done'},3,main),{items:picked,indices:[0,2,1],answer:'Done'})
  const legacy=parseImageSelection({ids:[1]},1,main)
  assert.deepEqual(legacy,{indices:[0],items:[{kind:'image',id:1}]})
  assert.deepEqual(completeDeliveryRefs(head[0],legacy.items,[0]),[{kind:'image',id:1}],'unselected newly created card is omitted')
  assert.deepEqual(completeDeliveryRefs(replaced.messages[1],legacy.items,[0],[original.id]),[{kind:'image',id:1},{kind:'render',id:original.id}],'edited card is still appended')
  assert.equal(parseImageSelection({ids:[1],items:picked},3,main),undefined)
  assert.equal(parseImageSelection({items:picked},3),undefined)
  assert.equal(decodeDeliveryRefs([{kind:'image',id:1},{kind:'image_group',ids:[2,1]}],2,main),undefined)
  assert.deepEqual(completeDeliveryRefs(replaced.messages[1],[{kind:'image',id:1}],[0],[original.id]),[{kind:'image',id:1},{kind:'render',id:original.id}])
  assert.deepEqual(completeDeliveryRefs(replaced.messages[1],picked,[0],[original.id]),picked)
  assert(explicitlyRequestsSourceOnly('只给我源码，不要预览'))
  assert(explicitlyRequestsSourceOnly('code only, please'))
  assert(!explicitlyRequestsSourceOnly('请做一个互动网站'))
  assert(!explicitlyRequestsSourceOnly('解释“不要渲染”的意思'))
  assert(hasRenderDeliverableHint('请画一张图片，并制作一个交互式网页'))
  assert(hasRenderDeliverableHint('Draw a cover for an SVG demo'))
  assert(!hasRenderDeliverableHint('再生成一张相同风格的封面'))
  assert(!hasRenderDeliverableHint('只给我代码，不要渲染HTML'))
  const idsForLimit=Array.from({length:180},(_,i)=>({kind:'render',id:'render_'+i.toString(16).padStart(32,'0')}))
  const largeCatalog=new Map(idsForLimit.map(item=>[item.id,item]))
  assert.equal(parseImageSelection({items:idsForLimit},0,largeCatalog),undefined)
  assert.equal(decodeDeliveryRefs(idsForLimit).length,180)
  const source='<div>'+('中文 long source\n'.repeat(2400))+'</div>'
  const args=JSON.stringify({kind:'html',source})
  assert(args.length>16001)
  const direct=(name,input)=>completeToolInput({name,input,json:'',complete:true})
  assert.deepEqual(direct(CREATE_RENDER_TOOL,{kind:'html',source}),{kind:'html',source})
  assert.equal(direct('shuheng_other',{kind:'html',source}),undefined)
  let deep={}
  for(let i=0;i<35;i++)deep={object:deep}
  assert.equal(direct(CREATE_RENDER_TOOL,deep),undefined)
  const cyclic={}
  cyclic.self=cyclic
  assert.equal(direct(CREATE_RENDER_TOOL,cyclic),undefined)
  const dangerous={}
  Object.defineProperty(dangerous,'source',{enumerable:true,get(){throw Error('Must not read getter')}})
  assert.equal(direct(CREATE_RENDER_TOOL,dangerous),undefined)
  assert.equal(direct(CREATE_RENDER_TOOL,{source:'x'.repeat(1190000)}),undefined)
  const eventStream=events=>new ReadableStream({start(controller){
   for(const event of events)controller.enqueue(new TextEncoder().encode('data: '+(event==='[DONE]'?event:JSON.stringify(event))+'\n\n'))
   controller.close()
  }})
  for(const format of ['completions','responses']){
   for(const name of [WRITE_RENDER_TOOL,'shuheng_other']){
    const entries=format==='completions' ? [{model:'m',choices:[{delta:{tool_calls:[{index:0,id:'c',function:{name,arguments:args.slice(0,13500)}}]}}]},
      {model:'m',choices:[{delta:{tool_calls:[{index:0,function:{arguments:args.slice(13500)}}]},finish_reason:'tool_calls'}]},'[DONE]'] :
      [{type:'response.output_item.added',output_index:0,item:{type:'function_call',call_id:'c',name,arguments:''}},
       {type:'response.function_call_arguments.delta',output_index:0,delta:args},
       {type:'response.completed',response:{model:'m',status:'completed',output:[{type:'function_call',call_id:'c',name,arguments:args}]}}]
    const calls=new Map()
    let early=false
    for await(const event of compatibleEvents(format,eventStream(entries),new AbortController().signal,'m')){
      if(event.type==='tool_stream_progress'&&event.renderCalls?.some(row=>row.name===name)){
        assert(![...calls.values()].some(call=>call.complete))
        early=true
      }
      captureAppTool(calls,event)
    }
    assert.equal(early,name===WRITE_RENDER_TOOL)
    assert.deepEqual(completeToolInput([...calls.values()][0]),name===WRITE_RENDER_TOOL ? {kind:'html',source} : undefined,format+' '+name)
   }
  }
  for(const name of [WRITE_RENDER_TOOL,'shuheng_other']){
   const calls=new Map()
   captureAppTool(calls,{type:'content_block_start',index:0,content_block:{type:'tool_use',name,input:{}}})
   for(let i=0;i<args.length;i+=1000)captureAppTool(calls,{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args.slice(i,i+1000)}})
   captureAppTool(calls,{type:'content_block_stop',index:0})
   assert.deepEqual(completeToolInput(calls.get(0)),name===WRITE_RENDER_TOOL ? {kind:'html',source} : undefined)
  }
  for(const name of ['shuheng_image','shuheng_web_search','shuheng_get_system_prompt','shuheng_select_images',WRITE_RENDER_TOOL]){
   const entries=[{model:'m',choices:[{delta:{tool_calls:[{index:0,id:'general',function:{name,arguments:'{"unfinished":'}}]}}]},
    {model:'m',choices:[{delta:{},finish_reason:'tool_calls'}]},'[DONE]']
   const calls=new Map()
   let tracked=false
   for await(const event of compatibleEvents('completions',eventStream(entries),new AbortController().signal,'m')){
    if(event.type==='tool_stream_progress'&&event.renderCalls?.some(row=>row.name===name))tracked=true
    captureAppTool(calls,event)
   }
   assert(tracked)
   assert.equal(calls.size,1)
   assert.equal(completeToolInput(calls.values().next().value),undefined,'malformed call can settle but must not dispatch')
  }
  const splitName='shuheng_update_r'
  const patch=JSON.stringify({changes:Array.from({length:4},()=>({replacement:'a'.repeat(6500)}))})
  const fragmented=[{model:'m',choices:[{delta:{tool_calls:[{index:0,id:'split-op',function:{name:splitName,arguments:patch.slice(0,18000)}}]}}]},
   {model:'m',choices:[{delta:{tool_calls:[{index:0,function:{name:'ender',arguments:patch.slice(18000)}}]},finish_reason:'tool_calls'}]},'[DONE]']
  const captured=new Map()
  for await(const event of compatibleEvents('completions',eventStream(fragmented),new AbortController().signal,'m'))captureAppTool(captured,event)
  assert.deepEqual(completeToolInput(captured.values().next().value),JSON.parse(patch),'large arguments must survive an incremental tool name')
  const incomplete=[{type:'response.output_item.done',output_index:0,item:{type:'function_call',call_id:'unfinished',name:WRITE_RENDER_TOOL,arguments:args}},
   {type:'response.completed',response:{model:'m',status:'incomplete'}}]
  const ignored=new Map()
  for await(const event of compatibleEvents('responses',eventStream(incomplete),new AbortController().signal,'m'))captureAppTool(ignored,event)
  assert.equal(ignored.size,0,'an explicitly incomplete Responses envelope cannot dispatch a card tool')
  const stable={type:'function_call',id:'image-item',call_id:'same-output-call',name:'shuheng_image',
   arguments:'{"action":"generate","prompt":"fixture"}'}
  const alias={...stable,id:'image-item-alias'}
  const progress=[]
  let closed
  for await(const event of compatibleEvents('responses',eventStream([
   {type:'response.output_item.added',output_index:7,item:stable},
   {type:'response.output_item.added',output_index:2,item:alias},
   {type:'response.output_item.done',output_index:2,item:alias},
   {type:'response.completed',response:{model:'m',status:'completed',output:[alias]}},
  ]),new AbortController().signal,'m')){
   if(event.type==='tool_stream_progress')progress.push(...(event.renderCalls??[]))
   if(event.type==='content_block_start'&&event.content_block.type==='tool_use')closed=event.clientToolSlot
  }
  assert.deepEqual(progress,[{slot:7,name:'shuheng_image'}])
  assert.equal(closed,7,'a lower terminal alias slot must settle the original live row')
  const {agentWireTool,agentRenderInput,RENDER_TOOLS,maxPartialToolArgumentLength}=await from('chat/renderArtifacts')
  const {canonicalAgentTool}=await from('api/appToolLimits')
  assert.equal(canonicalAgentTool('grep'),SEARCH_RENDER_TOOL)
  assert(maxPartialToolArgumentLength('wr')>192*1024,'split short tool names must not truncate large writes')
  assert.equal(canonicalAgentTool('shell'),'shell')
  const frame='<｜DSML｜ calls>\n<｜DSML｜ invoke name="read"><｜DSML｜ parameter name="offset" string="false">6085</｜DSML｜ parameter></｜DSML｜ invoke>\n</｜DSML｜ calls>'
  assert(isLeakedToolFrame(frame))
  assert(!isLeakedToolFrame('Code example:\n'+frame))
  assert(!isLeakedToolFrame('\`\`\`xml\n'+frame+'\n\`\`\`'))
  const sample='<main>START</main>\n'+('<p>line</p>\n').repeat(1200)
  const blocked=createRenderToolSession(async()=>({syntax:{status:'passed'},launch:{status:'dependency-unavailable'}}),
    (_kind,source)=>({status:source.includes('START')?'unsupported':'supported',resources:[{status:'unsupported',line:1}]}))
  const modelWrite=agentWireTool(RENDER_TOOLS.find(t=>t.name===WRITE_RENDER_TOOL))
  assert.equal(modelWrite.name,'write')
  assert(modelWrite.input_schema.properties.content)
  const dw=await run(blocked,WRITE_RENDER_TOOL,agentRenderInput('write',{kind:'html',content:sample}))
  const fid=dw.result.id
  const failed=await blocked.run(CHECK_RENDER_TOOL,{id:fid,mode:'both'},new Map())
  assert.equal(failed.result.verdict,'blocked')
  assert.equal(failed.result.error,'cdn_unsupported')
  assert(!failed.write)
  assert(!blocked.recoverableDrafts().length)
  const match=(await blocked.run(SEARCH_RENDER_TOOL,agentRenderInput('grep',{path:fid,pattern:'START'}),new Map())).result.matches[0]
  assert.equal((await blocked.run(UPDATE_RENDER_TOOL,agentRenderInput('edit',{file_path:fid,location:match.location,old_string:'WRONG',new_string:'fixed'}),new Map())).result.ok,false)
  const fixedCard=await run(blocked,UPDATE_RENDER_TOOL,agentRenderInput('edit',{file_path:fid,location:match.location,old_string:'START',new_string:'fixed'}))
  assert.equal(fixedCard.write.next.id,fid)
  assert.equal(fixedCard.result.verdict,'unverified','supported external dependency was not launched')
  const vis=new Map([[fid,fixedCard.write.next]])
  const lineWindow=await blocked.run(READ_RENDER_TOOL,agentRenderInput('read',{file_path:fid,offset:65,limit:3}),vis)
  assert.equal(lineWindow.result.line,65)
  assert.equal(lineWindow.result.source.split('\n').filter(Boolean).length,3)
  assert.equal(agentRenderInput('read',{file_path:fid,offset:0}),undefined)
  const p1=await blocked.run(READ_RENDER_TOOL,{id:fid,mode:'full'},vis)
  assert(p1.result.nextOffset>0)
  const p2=await blocked.run(READ_RENDER_TOOL,agentRenderInput('read',{file_path:fid,cursor:p1.result.nextOffset}),vis)
  assert(p2.result.ok&&p2.result.line>1)
  const watchdog=createAgentJournal()
  watchdog.noteRenderVerdict(failed.result)
  assert(watchdog.blockedRender(fid))
  assert(watchdog.receipts().some(row=>row.result.verdict==='blocked'))
  for(let i=0;i<4;i++){
    watchdog.begin({name:READ_RENDER_TOOL,wireName:'read',id:'read-'+i},{id:fid,mode:i%2?'full':'range'})
    watchdog.record(p1.result)
    assert.equal(watchdog.endBatch(),i===3)
    const rows=watchdog.take()
    assert.equal(rows[0].name,'read')
    if(i)assert(rows[0].result.repeated&&!rows[0].result.source)
  }
  const repair=createAgentJournal()
  repair.noteRenderVerdict({...failed.result,draft:false})
  assert.equal(repair.renderRepairs().length,0,'read-only historical audit cannot authorize edits')
  repair.noteRenderVerdict({...failed.result,draft:true})
  assert.equal(repair.renderRepairs()[0].id,fid)
  assert.equal(repair.renderRepairs()[0].error,'cdn_unsupported')
  repair.noteRenderVerdict({id:fid,ok:true,verdict:'unverified',cdn:{status:'supported'}})
  assert.equal(repair.renderRepairs().length,1,'partial check cannot suppress repair')
  assert.deepEqual([repair.retryRenderFinish(),repair.retryRenderFinish(),repair.retryRenderFinish()],[true,true,false])
  repair.begin({name:UPDATE_RENDER_TOOL,wireName:'edit',id:'fix'},{id:fid})
  repair.record(fixedCard.result)
  assert.equal(repair.renderRepairs().length,0,'verified compatibility of the replacement clears the failure')
  assert(!repair.blockedRender(fid))
  repair.begin({name:UPDATE_RENDER_TOOL,wireName:'edit',id:'bad-edit'},{id:fid})
  repair.record({...failed.result,draft:false,error:'code_check_failed'})
  assert.equal(repair.renderRepairs()[0].error,'code_check_failed')
  assert(!repair.blockedRender(fid),'bad edit does not invalidate the unchanged good version')
  repair.noteRenderVerdict({...fixedCard.result,verdict:'passed'})
  assert.equal(repair.renderRepairs().length,1,'checking the original revision cannot clear a rejected edit')
  repair.begin({name:'shuheng_create_render',wireName:'create_render',id:'fix-again'},{id:fid})
  repair.record(fixedCard.result)
  assert.equal(repair.renderRepairs().length,0)

  const wireHistory=createAgentJournal()
  wireHistory.begin({name:READ_RENDER_TOOL,wireName:'read',id:'short-offset'},
    {id:fid,startLine:65,lineLimit:3},{file_path:fid,offset:65,limit:3})
  wireHistory.record(lineWindow.result)
  assert.deepEqual(wireHistory.take()[0].input,{file_path:fid,offset:65,limit:3})
  const twoBad=createRenderToolSession(check,()=>({status:'unsupported'}),'两个 HTML')
  const one=await run(twoBad,WRITE_RENDER_TOOL,{...doc(35),slot:'C1'})
  const two=await run(twoBad,WRITE_RENDER_TOOL,{...doc(36),slot:'C2'})
  for(const card of [one,two]){
    const defect=await run(twoBad,CHECK_RENDER_TOOL,{id:card.result.id,mode:'both'})
    assert.equal(defect.result.verdict,'blocked')
    assert(!defect.write)
  }
  assert(!twoBad.endTools(),'separate blocked cards must get a chance to be repaired')
  const frag=await twoBad.run(CHECK_RENDER_TOOL,{kind:'html',source:'<p>sample</p>',mode:'cdn'},new Map())
  assert(frag.result.fragment)
  assert.equal(frag.result.verdict,'blocked')
  assert.equal(frag.result.ok,false)
  for(let i=0;i<14;i++)watchdog.noteRenderVerdict({...failed.result,id:'render_extra_'+i,verdict:'passed'})
  assert(watchdog.blockedRender(fid),'receipt eviction must not unblock a known-bad card')
  const grepFirst=await blocked.run(SEARCH_RENDER_TOOL,agentRenderInput('grep',{path:fid,pattern:'<p>'}),vis)
  assert.equal(grepFirst.result.matches.length,6)
  assert(grepFirst.result.nextOffset>0)
  const grepSecond=await blocked.run(SEARCH_RENDER_TOOL,agentRenderInput('grep',
    {path:fid,pattern:'<p>',cursor:grepFirst.result.nextOffset}),vis)
  assert(grepSecond.result.matches[0].line>grepFirst.result.matches[5].line)
  const wirePrivacy=createAgentJournal()
  wirePrivacy.begin({name:'shuheng_browser',wireName:'browser',id:'b'},{action:'list'})
  wirePrivacy.record({ok:true,items:'private data'})
  assert.deepEqual(wirePrivacy.take(false)[0].result,{ok:false,error:'browser_access_changed'})
  const historicalID='render_'+'a'.repeat(32)
  let historicalVisible=visibleRenders([{role:'assistant',renderRevisions:[
    {id:historicalID,revision:1,kind:'html',source:'<p>v0</p>'}]}])
  const historicalSession=createRenderToolSession(check,()=>({status:'none_detected'}))
  assert(!historicalSession.endTools())
  assert(!historicalSession.draftIDs().length&&!historicalSession.full())
  const historicalEdits=[
    {name:UPDATE_RENDER_TOOL,query:'v0',source:'<p>v1</p>',
      input:location=>({id:historicalID,changes:[{location,replacement:'v1'}]})},
    {name:WRITE_RENDER_TOOL,query:'v1',source:'<p>v2</p>',
      input:location=>({id:historicalID,location,source:'<p>v2</p>'})},
    {name:CREATE_RENDER_TOOL,query:'v2',source:'<p>v3</p>',
      input:location=>({id:historicalID,location,source:'<p>v3</p>'})},
    {name:UPDATE_RENDER_TOOL,query:'v3',source:'<p>v4</p>',
      input:location=>({id:historicalID,changes:[{location,replacement:'v4'}]})},
  ]
  let historicalSource='<p>v0</p>'
  for(const [index,edit] of historicalEdits.entries()){
    const found=await historicalSession.run(SEARCH_RENDER_TOOL,{id:historicalID,query:edit.query},historicalVisible)
    assert(found.result.ok&&found.result.matches.length)
    const input=edit.input(found.result.matches[0].location)
    const outcome=await historicalSession.run(edit.name,input,historicalVisible)
    assert(outcome.result.ok&&outcome.write)
    assert.equal(outcome.write.next.id,historicalID)
    assert.equal(outcome.write.next.source,edit.source)
    historicalSession.commitWrite(outcome.write)
    historicalSource=outcome.write.next.source
    historicalVisible=visibleRenders([{role:'assistant',renderRevisions:[outcome.write.next]}])
    historicalSession.observe(edit.name,input,outcome.result,historicalVisible)
    assert.equal(historicalVisible.get(historicalID).source,historicalSource)
    assert.equal(historicalSession.endTools(),index===3)
  }
  assert.equal(historicalSource,'<p>v4</p>')
  assert.equal(historicalVisible.get(historicalID).id,historicalID)
  assert.equal(historicalVisible.get(historicalID).source,historicalSource)
  assert(!historicalSession.draftIDs().length&&!historicalSession.full())
  const fifthSearch=await historicalSession.run(SEARCH_RENDER_TOOL,{id:historicalID,query:'v4'},historicalVisible)
  assert(fifthSearch.result.ok&&fifthSearch.result.matches.length)
  const fifthInput={id:historicalID,changes:[{location:fifthSearch.result.matches[0].location,replacement:'v5'}]}
  const fifth=await historicalSession.run(UPDATE_RENDER_TOOL,fifthInput,historicalVisible)
  assert.equal(fifth.result.error,'repair_limit')
  assert.equal(fifth.write,undefined)
  historicalSession.observe(UPDATE_RENDER_TOOL,fifthInput,fifth.result,historicalVisible)
  assert.equal(historicalVisible.get(historicalID).id,historicalID)
  assert.equal(historicalVisible.get(historicalID).source,historicalSource)
  assert(historicalSession.endTools())
  const resetSession=createRenderToolSession(check,()=>({status:'none_detected'}))
  assert(!resetSession.endTools())
  const resetVisible=new Map(historicalVisible)
  const resetSearch=await resetSession.run(SEARCH_RENDER_TOOL,{id:historicalID,query:'v4'},resetVisible)
  assert(resetSearch.result.ok&&resetSearch.result.matches.length)
  const resetInput={id:historicalID,changes:[{location:resetSearch.result.matches[0].location,replacement:'v5'}]}
  const resetOutcome=await resetSession.run(UPDATE_RENDER_TOOL,resetInput,resetVisible)
  assert(resetOutcome.result.ok&&resetOutcome.write)
  assert.equal(resetOutcome.write.next.id,historicalID)
  assert.equal(resetOutcome.write.next.source,'<p>v5</p>')
  resetSession.commitWrite(resetOutcome.write)
  resetVisible.set(historicalID,resetOutcome.write.next)
  resetSession.observe(UPDATE_RENDER_TOOL,resetInput,resetOutcome.result,resetVisible)
  assert(!resetSession.endTools())
  console.log('PASS render model: one current ID, drafts, checked patch and stale/overlap, legacy sync, paginated search/read, ordered delivery and all three streaming tool shapes')
 }finally{await rm(temp,{recursive:true,force:true})}
})().catch(error=>{console.error(error);process.exitCode=1})
