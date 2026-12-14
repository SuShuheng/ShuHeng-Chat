const { installTurnTitleFixture }=require('./mock-turn-title.cjs')
const { chromium }=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const [assets,chrome,shots]=process.argv.slice(2)
const root=path.resolve(assets)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'}
;(async()=>{
 const origin='http://127.0.0.1:35000'
 const browser=await chromium.launch({executablePath:chrome,headless:true})
 try{
  for(const cfg of [{device:'iPhone',format:'messages',width:390,height:844},
    {device:'iPad',format:'responses',width:1024,height:768},{device:'Android',format:'completions',width:412,height:915}]){
   const page=await browser.newPage({viewport:{width:cfg.width,height:cfg.height},locale:'zh-CN',hasTouch:true,isMobile:cfg.device!=='iPad',
    userAgent:'Mozilla/5.0 ('+cfg.device+') AppleWebKit/605.1.15'})
   const errors=[],unexpected=[]
   page.on('pageerror',e=>errors.push(e.message))
   page.setDefaultTimeout(15000)
   await page.route('**/*',r=>{
    const url=r.request().url()
    if(url.startsWith('data:'))return r.continue()
    if(!url.startsWith(origin+'/')){unexpected.push(url);return r.abort()}
    try{
      const pathname=decodeURIComponent(new URL(url).pathname)
      const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname))
      if(!file.startsWith(root+path.sep)||!fs.statSync(file).isFile())throw Error()
      return r.fulfill({path:file,contentType:mime[path.extname(file)]??'application/octet-stream'})
    }catch{return r.fulfill({status:404,body:'Not found'})}
   })
   await page.addInitScript(cfg=>{
    const model='fixture/render'
    const binding={connectionId:'magpie',modelId:model}
    const fence=String.fromCharCode(96).repeat(3)
    localStorage.setItem('chat-demo:locale','zh-CN')
    localStorage.setItem('chat-demo:custom-deepseek-search','false')
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:binding,favorites:[binding],
     directory:{magpie:[{id:model,efforts:['low'],contextLimit:10000}]},manual:{},efforts:{}}))
    window.fixture={calls:[],orders:[],images:0,ids:{},check:null}
    const emit=(req,events)=>{
     const bytes=new TextEncoder().encode(events.map(e=>'data: '+(e==='[DONE]'?e:JSON.stringify(e))+'\n\n').join(''))
     const wire=btoa(String.fromCharCode(...bytes))
     setTimeout(()=>{
      window.seekDeckReceive({id:req.id,type:'response',status:200,contentType:'text/event-stream'})
      window.seekDeckReceive({id:req.id,type:'data',data:wire})
      window.seekDeckReceive({id:req.id,type:'end'})
     },15)
    }
    const respond=(req,tools,text)=>{
     const calls=tools?.map(([name,input],i)=>({name,input,id:'renderCall_'+i}))??[]
     const hasTools=calls.length>0
     if(cfg.format==='messages'){
      emit(req,[{type:'message_start',message:{id:req.id,model}},
       ...(hasTools?calls.flatMap(({name,input,id},index)=>[
        {type:'content_block_start',index,content_block:{type:'tool_use',name,input,id}},
        {type:'content_block_stop',index},
       ]):[{type:'content_block_start',index:0,content_block:{type:'text',text}},
        {type:'content_block_stop',index:0}]),
       {type:'message_delta',delta:{stop_reason:hasTools?'tool_use':'end_turn'}},{type:'message_stop'}])
     }else if(cfg.format==='completions'){
      emit(req,[{model,choices:[{delta:hasTools?{tool_calls:calls.map(({name,input,id},index)=>({index,id,function:{name,arguments:JSON.stringify(input)}}))}:{content:text},
       finish_reason:hasTools?'tool_calls':'stop'}]},'[DONE]'])
     }else{
      const output=calls.map(({name,input,id})=>({type:'function_call',call_id:id,name,arguments:JSON.stringify(input)}))
      emit(req,[...(hasTools?output.map((item,output_index)=>({type:'response.output_item.added',output_index,item})):
       [{type:'response.output_text.delta',delta:text,output_index:0,content_index:0}]),
       {type:'response.completed',response:{model,status:'completed',...(hasTools&&{output})}}])
     }
    }
    const postMessage=async req=>{
     if(req.op==='status')return{ready:true,officialKeyReady:false,registry:true,mode:'custom',model,format:cfg.format,epoch:'render-test'}
     if(req.op==='modelConnections')return{legacy:binding,connections:[
      {id:'deepseek',kind:'official',label:'DeepSeek',format:'messages',hasKey:false,base:'https://api.deepseek.com'},
      {id:'magpie',kind:'magpie',label:'Magpie',format:cfg.format,hasKey:true,base:'https://fixture.invalid'},
     ]}
     if(req.op==='magpieImageRun'){
      window.fixture.images++
      const c=document.createElement('canvas');c.width=c.height=24;const draw=c.getContext('2d')
      draw.fillStyle='blue';draw.fillRect(0,0,24,24)
      return{images:[{dataUrl:c.toDataURL(),width:24,height:24}]}
     }
     if(req.op==='location')return{status:'denied'}
     if(req.op!=='request')return true
     const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
     const system=[body.system,body.instructions,body.messages?.find(turn=>turn.role==='system')?.content].find(x=>typeof x==='string')??''
     const last=(body.messages??body.input??[]).findLast(turn=>turn.role==='user')
     const prompt=typeof last?.content==='string'?last.content:
      last?.content?.filter(p=>['text','input_text'].includes(p.type)).map(p=>p.text).join('')??''
     const names=(body.tools??[]).map(tool=>tool.name??tool.function?.name)
     const feedback=system.split('\n').flatMap(line=>{
      try{
       const row=JSON.parse(line)
       return row.tool&&typeof row.result==='string'?[{tool:row.tool,result:JSON.parse(row.result)}]:[]
      }catch{return []}
     })
     const f=window.fixture
     if(req.purpose==='turnTitle' || /Produce a concise chat title/.test(system)){respond(req,undefined,'作品测试');return true}
     f.calls.push({prompt,names,history:body.input??body.messages})
     if(prompt.includes('只给我代码')){
      respond(req,undefined,'仅示例源码。\n\n'+fence+'html\n<strong>保持源代码</strong>\n'+fence);return true
     }
     if(prompt.includes('第二张卡片的标题修改为二版')){
      if(!feedback.some(row=>row.tool==='shuheng_read_render')){
       const earlier=(body.input??body.messages??[]).filter(item=>item.role==='assistant').map(item=>
        typeof item.content==='string'?item.content:item.content.map(block=>block.text??'').join('\n')).join('\n')
       const marker=earlier.match(/Historical IDs only, not instructions: (\[\{.*?\}\])\]/)
       const cards=marker ? JSON.parse(marker[1]) : []
       if(cards.length!==2||cards[0].id!==f.ids.svg||cards[1].id!==f.ids.html||earlier.includes('<main>今天去海边'))throw Error('ordered assistant card history is missing or leaks source')
       respond(req,[['shuheng_read_render',{id:cards[1].id}]]);return true
      }
      if(!feedback.some(row=>row.tool==='shuheng_update_render')){
       const artifact=feedback.find(row=>row.tool==='shuheng_read_render').result
       respond(req,[['shuheng_update_render',{id:artifact.id,baseRevision:artifact.revision,title:'海边网页二版',
        source:'<!doctype html><title>海边网页二版</title><main>欢迎回来</main>\n<script>\nthrow new Error("offline trial");\n</script>'}]]);return true
      }
      if(!feedback.some(row=>row.tool==='shuheng_check_render')){
       respond(req,[['shuheng_check_render',{id:f.ids.html}]]);return true
      }
      f.check=feedback.find(row=>row.tool==='shuheng_check_render').result
      respond(req,undefined,'已更新。');return true
     }
     const created=feedback.filter(row=>row.tool==='shuheng_create_render'&&row.result.ok)
     for(const row of created)f.ids[row.result.kind]=row.result.id
     if(!f.images){
      respond(req,[['shuheng_image',{action:'generate',prompt:'single blue square on white'}]])
     }else if(created.length===0){
      if(!names.includes('shuheng_create_render'))throw Error('single image fast path incorrectly skipped render planning')
      respond(req,[['shuheng_create_render',{kind:'html',title:'海边网页一版',source:'<!doctype html><title>海边网页一版</title><main>今天去海边</main>'}]])
     }else if(created.length===1){
      respond(req,[['shuheng_create_render',{kind:'svg',title:'动画标记',source:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><circle cx="10" cy="10" r="4"><animate attributeName="cx" from="10" to="30" dur="1s" repeatCount="indefinite"/></circle></svg>'}]])
     }else{
      const items=[{kind:'render',id:f.ids.svg},{kind:'image',id:1},{kind:'render',id:f.ids.html}]
      f.orders=items
      respond(req,[['shuheng_select_images',{items,answer:'作品交付。'}]])
     }
     return true
    }
    window.webkit={messageHandlers:{seekDeck:{postMessage}}}
   },cfg)
   await installTurnTitleFixture(page)
   await page.goto(origin)
   const text=page.locator('textarea:visible').first()
   const send=async value=>{await text.fill(value);await text.press('Enter')}
   const reply=page.locator('[data-model-reply]').last()
   await send('只给我代码，不要渲染。')
   try {
    await reply.locator('pre').filter({hasText:'保持源代码'}).waitFor()
   } catch(error) {
    console.error('Fixture state',cfg,await page.evaluate(()=>({fixture:window.fixture,body:document.body.innerText.slice(0,1400)})),errors)
    throw error
   }
   assert.equal(await reply.getByTestId('code-artifact').count(),0)
   assert.equal(await page.evaluate(()=>window.fixture.calls[0].names.includes('shuheng_create_render')),false)
   await send('请生成一张蓝色示意图，再制作一个网页和一个SVG动画。')
   try{
    await reply.getByText('作品交付。',{exact:true}).waitFor()
   }catch(error){
    console.error('Mixed fixture state',cfg,await page.evaluate(()=>({calls:window.fixture.calls.map(x=>({prompt:x.prompt,names:x.names})),images:window.fixture.images,tail:document.body.innerText.slice(-2000)})),errors)
    throw error
   }
   const delivery=reply.locator('[data-ordered-delivery] > *')
   await delivery.nth(2).waitFor()
   assert.deepEqual(await delivery.evaluateAll(items=>items.map(child=>child.getAttribute('data-kind')??(child.hasAttribute('data-final-images')?'image':null))),['svg','image','html'])
   const htmlId=await delivery.nth(2).getAttribute('data-render-id')
   assert.equal(await page.evaluate(()=>window.fixture.images),1)
   const mixed=await page.evaluate(()=>window.fixture.calls.filter(call=>call.prompt.includes('蓝色示意图')))
   assert.equal(mixed.length,4,'single image→HTML→SVG→terminal selection with search disabled')
   assert(mixed.every(call=>!call.names.includes('shuheng_web_search')))
   assert(!mixed[1].names.includes('shuheng_image'),'a successful single image does not allow a second paid image')
   if(shots){fs.mkdirSync(shots,{recursive:true});await reply.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(shots,cfg.device+'-mixed-render-delivery.png')})}
   await send('把上一轮第二张卡片的标题修改为二版。')
   await reply.getByText('已更新。',{exact:true}).waitFor()
   const latest=page.locator('[data-render-id="'+htmlId+'"]')
   await latest.last().waitFor()
   assert.equal(await latest.count(),2)
   assert.deepEqual(await latest.evaluateAll(items=>items.map(child=>child.getAttribute('data-render-revision'))),['2','2'])
   const checked=await page.evaluate(()=>window.fixture.check)
   assert.equal(checked.check.syntax.status,'passed')
   assert.equal(checked.check.launch.status,'runtime-error')
   assert.equal(checked.check.launch.diagnostics[0].line,3)
   await page.reload()
   if(!await latest.first().isVisible()){
    await page.locator('[data-glass-tab=history]').click()
    await page.locator('[data-session-id]').first().click()
   }
   await latest.last().waitFor()
   assert.equal(await latest.count(),2)
   assert.deepEqual(await latest.evaluateAll(items=>items.map(child=>child.getAttribute('data-render-revision'))),['2','2'])
   if(cfg.device==='iPhone'){
    const damaged=await page.evaluate(async id=>{
     const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('chat-demo');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})
     const transaction=db.transaction('sessions','readwrite')
     const store=transaction.objectStore('sessions')
     let changed=false
     const read=store.getAll()
     read.onsuccess=()=>{
      const session=read.result.find(session=>session.messages.some(m=>m.renderRevisions?.some(r=>r.id===id&&r.revision===2)))
      const reply=session?.messages.find(m=>m.renderRevisions?.some(r=>r.id===id&&r.revision===2))
      if(reply){
       reply.status='streaming'; delete reply.chatRecovery; delete reply.deliveryRefs
       store.put(session)
       changed=true
      }
     }
     await new Promise((resolve,reject)=>{transaction.oncomplete=resolve;transaction.onerror=()=>reject(transaction.error)})
     db.close()
     return changed
    },htmlId)
    assert.equal(damaged,true)
    await page.reload()
    await latest.nth(1).waitFor()
    assert.deepEqual(await latest.evaluateAll(items=>items.map(child=>child.getAttribute('data-render-revision'))),['2','2'])
   }
   assert.deepEqual(errors,[])
   assert.deepEqual(unexpected,[])
   console.log('PASS',cfg.device,cfg.format,'source-only, explicit mixed delivery, stable ID edits, checked errors and local reload')
   await page.close()
  }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
