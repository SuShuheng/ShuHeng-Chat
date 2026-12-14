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
    'chat/renderArtifacts','chat/imageSelection','chat/branches','chat/billingUsage',
    'api/appToolLimits','api/compatible','api/responseSummary','api/sse','chat/sync/protocol',
    '../utils/id',
  ]
  for(const mod of mods){
   const content=await readFile(path.join(__dirname,'../web/src/services',mod+'.ts'),'utf8')
   const file=path.join(temp,'services',mod+'.js')
   await mkdir(path.dirname(file),{recursive:true})
   await writeFile(file,stripTypeScriptTypes(content))
  }
  const from=mod=>import(pathToFileURL(path.join(temp,'services',mod+'.js')))
  const {CREATE_RENDER_TOOL,UPDATE_RENDER_TOOL,READ_RENDER_TOOL,CHECK_RENDER_TOOL,completeDeliveryRefs,
    invokeRender,visibleRenders,decodeRevisions,decodeDeliveryRefs,deliveredRenderHistory,explicitlyRequestsSourceOnly,hasRenderDeliverableHint}=await from('chat/renderArtifacts')
  const {captureAppTool,completeToolInput,parseImageSelection}=await from('chat/imageSelection')
  const {getVisibleMessages,selectVersion}=await from('chat/branches')
  const {compatibleEvents}=await from('api/compatible')
  const {safeSession,parseRecord}=await from('chat/sync/protocol')
  const check=async(kind,source)=>({syntax:'fixture',kind,length:source.length})
  const empty=new Map()
  const created=await invokeRender(CREATE_RENDER_TOOL,{kind:'html',source:'<p>Original</p>'},empty,[],check)
  assert.equal(created.result.ok,true)
  const original=created.next
  const head=[{id:'a',role:'assistant',renderRevisions:[original],selectedChildId:'b'}]
  const range=visibleRenders(head)
  const edit=await invokeRender(UPDATE_RENDER_TOOL,{id:original.id,source:'<p>Edited</p>',baseRevision:1},range,[],check)
  assert.equal(edit.next.revision,2)
  assert.equal(edit.next.id,original.id)
  const later=[...head,{id:'b',parentId:'a',role:'assistant',renderRevisions:[edit.next]}]
  const side=await invokeRender(UPDATE_RENDER_TOOL,{id:original.id,source:'<p>Other branch</p>',baseRevision:1},range,[],check)
  const session={rootMessageId:'a',messages:[...later,{id:'c',parentId:'a',role:'assistant',renderRevisions:[side.next]}]}
  const main=visibleRenders(getVisibleMessages(session))
  const sibling=visibleRenders(getVisibleMessages(selectVersion(session,'c')))
  assert.equal(main.get(original.id).source,'<p>Edited</p>')
  assert.equal(sibling.get(original.id).source,'<p>Other branch</p>')
  assert.equal(visibleRenders(later.slice(1)).size,0,'a revision without its ancestor cannot leak into another conversation')
  const stale=await invokeRender(UPDATE_RENDER_TOOL,{id:original.id,source:'stale',baseRevision:1},main,[],check)
  assert.equal(stale.result.error,'stale_revision')
  const missing=await invokeRender(READ_RENDER_TOOL,{id:original.id},empty,[],check)
  assert.equal(missing.result.error,'artifact_not_found_in_visible_branch')
  const packed=JSON.parse(JSON.stringify(edit.next))
  assert.deepEqual(decodeRevisions([packed]),[edit.next])
  const syncSession={...session,id:'fixture',title:'Render check',createdAt:4,updatedAt:5,messages:session.messages.map(
   row=>({...row,blocks:[],status:'done',createdAt:4,artifactTools:true,
   deliveryRefs:[{kind:'render',id:original.id}]}))}
  const synced=parseRecord(JSON.parse(JSON.stringify({version:1,session:safeSession(syncSession),files:{}})),'fixture')
  assert.equal(visibleRenders(getVisibleMessages(synced.session)).get(original.id).source,edit.next.source)
  const damaged=JSON.parse(JSON.stringify(synced))
  damaged.session.messages[0].renderRevisions[0].revision='1'
  assert.throws(()=>parseRecord(damaged,'fixture'),/dav-format/)
  assert.equal(decodeRevisions([{...packed,source:'',revision:-1}]),undefined)
  assert.deepEqual(await invokeRender(CHECK_RENDER_TOOL,{id:original.id},main,[],check),
    {result:{id:original.id,revision:2,check:{syntax:'fixture',kind:'html',length:13}}})
  const drawing=(await invokeRender(CREATE_RENDER_TOOL,{kind:'svg',source:'<svg/>'},main,[],check)).next
  const both=visibleRenders([...later,{role:'assistant',renderRevisions:[drawing]}])
  const reversed={role:'assistant',deliveryRefs:[{kind:'render',id:drawing.id},{kind:'image',id:1},{kind:'render',id:original.id}]}
  const marker=deliveredRenderHistory(reversed,both)
  assert(marker.indexOf(drawing.id)<marker.indexOf(original.id)&&marker.includes('"card":2,"position":3')&&!marker.includes('<p>'))
  assert(!marker.includes(side.next.source))
  const picked=[{kind:'image',id:1},{kind:'render',id:original.id},{kind:'image_group',ids:[3,2]}]
  assert.deepEqual(parseImageSelection({items:picked,answer:'Done'},3,main),{items:picked,indices:[0,2,1],answer:'Done'})
  const legacy=parseImageSelection({ids:[1]},1,main)
  assert.deepEqual(legacy,{indices:[0],items:[{kind:'image',id:1}]})
  assert.deepEqual(completeDeliveryRefs(head[0],legacy.items,[0]),[{kind:'image',id:1}],'unselected newly created card is omitted')
  assert.deepEqual(completeDeliveryRefs(later[1],legacy.items,[0]),[{kind:'image',id:1},{kind:'render',id:original.id}],'edited card is still appended')
  assert.equal(parseImageSelection({ids:[1],items:picked},3,main),undefined)
  assert.equal(parseImageSelection({items:picked},3),undefined)
  assert.equal(decodeDeliveryRefs([{kind:'image',id:1},{kind:'image_group',ids:[2,1]}],2,main),undefined)
  assert.deepEqual(completeDeliveryRefs(later[1],[{kind:'image',id:1}],[0]),[{kind:'image',id:1},{kind:'render',id:original.id}])
  assert.deepEqual(completeDeliveryRefs(later[1],picked,[0]),picked)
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
   for(const name of [CREATE_RENDER_TOOL,'shuheng_other']){
    const entries=format==='completions' ? [{model:'m',choices:[{delta:{tool_calls:[{index:0,id:'c',function:{name,arguments:args.slice(0,13500)}}]}}]},
      {model:'m',choices:[{delta:{tool_calls:[{index:0,function:{arguments:args.slice(13500)}}]},finish_reason:'tool_calls'}]},'[DONE]'] :
      [{type:'response.output_item.added',output_index:0,item:{type:'function_call',call_id:'c',name,arguments:''}},
       {type:'response.function_call_arguments.delta',output_index:0,delta:args},
       {type:'response.completed',response:{model:'m',status:'completed',output:[{type:'function_call',call_id:'c',name,arguments:args}]}}]
    const calls=new Map()
    for await(const event of compatibleEvents(format,eventStream(entries),new AbortController().signal,'m'))captureAppTool(calls,event)
    assert.deepEqual(completeToolInput([...calls.values()][0]),name===CREATE_RENDER_TOOL ? {kind:'html',source} : undefined,format+' '+name)
   }
  }
  for(const name of [CREATE_RENDER_TOOL,'shuheng_other']){
   const calls=new Map()
   captureAppTool(calls,{type:'content_block_start',index:0,content_block:{type:'tool_use',name,input:{}}})
   for(let i=0;i<args.length;i+=1000)captureAppTool(calls,{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args.slice(i,i+1000)}})
   captureAppTool(calls,{type:'content_block_stop',index:0})
   assert.deepEqual(completeToolInput(calls.get(0)),name===CREATE_RENDER_TOOL ? {kind:'html',source} : undefined)
  }
  console.log('PASS render model: branch revisions and CAS, reload codecs, ordered visuals, mandatory edited card, source-only gate and all three tool capture shapes')
 }finally{await rm(temp,{recursive:true,force:true})}
})().catch(error=>{console.error(error);process.exitCode=1})
