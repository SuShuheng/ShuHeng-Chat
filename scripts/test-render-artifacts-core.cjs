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
    'chat/renderArtifacts','chat/previewNetwork','chat/imageSelection','chat/branches','chat/billingUsage',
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
    completeDeliveryRefs,createRenderToolSession,replaceRenderSource,visibleRenders,decodeRevisions,decodeDeliveryRefs,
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
  const tools=createRenderToolSession(check,()=>({status:'none_detected'}))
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
  console.log('PASS render model: one current ID, drafts, checked patch and stale/overlap, legacy sync, paginated search/read, ordered delivery and all three streaming tool shapes')
 }finally{await rm(temp,{recursive:true,force:true})}
})().catch(error=>{console.error(error);process.exitCode=1})
