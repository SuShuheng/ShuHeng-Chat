const { installTurnTitleFixture }=require('./mock-turn-title.cjs')
const {setZoom,measure,expectScale}=require('./measure-agent-zoom.cjs')
const { chromium,webkit }=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const [assets,chrome,shots]=process.argv.slice(2)
const root=path.resolve(assets)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'}
;(async()=>{
 const origin='http://127.0.0.1:35000'
 const engine=process.env.TEST_WEBKIT?webkit:chromium
 const browser=await engine.launch({executablePath:chrome,headless:true})
 try{
  for(const cfg of [{device:'iPhone',format:'messages',width:390,height:844},
    {device:'iPad',format:'responses',width:1024,height:768},{device:'Android',format:'completions',width:412,height:915}]){
   if(engine===webkit&&cfg.device==='Android')continue
   cfg.missingKey=!!process.env.TEST_MODE_MISSING_KEY
   if(process.env.TODO_EDGE&&cfg.device!=='iPhone'){continue}
   if(process.env.TODO_EDGE){cfg.width=320;cfg.height=568}
   const page=await browser.newPage({viewport:{width:cfg.width,height:cfg.height},locale:'zh-CN',hasTouch:true,isMobile:cfg.device!=='iPad',colorScheme:process.env.AGENT_DARK?'dark':'light',reducedMotion:process.env.TODO_REDUCED?'reduce':'no-preference',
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
    const model='Agent Demo'
    const binding={connectionId:'magpie',modelId:model}
    const fence=String.fromCharCode(96).repeat(3)
    localStorage.setItem('chat-demo:locale','zh-CN')
    localStorage.setItem('chat-demo:tool-limit','10')
    localStorage.setItem('chat-demo:custom-deepseek-search','false')
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify(cfg.missingKey?{favorites:[]}:{defaultRef:binding,favorites:[binding],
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
     const calls=tools?.map(([name,input],i)=>({name,input,id:'renderCall_'+window.fixture.calls.length+'_'+i}))??[]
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
    const stagedWrite=(req,input)=>{
     const name='shuheng_write_render',id='staged-render-write'
     const args=JSON.stringify(input),half=10000
     const stage=cfg.format==='messages'?
      [{type:'message_start',message:{id:req.id,model}},
       {type:'content_block_start',index:0,content_block:{type:'tool_use',id,name,input:{}}},
       {type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args.slice(0,half)}}]:
      cfg.format==='responses'?
       [{type:'response.output_item.added',output_index:0,item:{type:'function_call',id,call_id:id,name,arguments:''}},
        {type:'response.function_call_arguments.delta',output_index:0,delta:args.slice(0,half)}]:
       [{model,choices:[{delta:{tool_calls:[{index:0,id,function:{name,arguments:args.slice(0,half)}}]}}]}]
     const final=cfg.format==='messages'?
      [{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args.slice(half)}},
       {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}]:
      cfg.format==='responses'?[{type:'response.function_call_arguments.delta',output_index:0,delta:args.slice(half)},
       {type:'response.output_item.done',output_index:0,item:{type:'function_call',id,call_id:id,name,arguments:args}},
       {type:'response.completed',response:{model,status:'completed',output:[{type:'function_call',id,call_id:id,name,arguments:args}]}}]:
      [{model,choices:[{delta:{tool_calls:[{index:0,function:{arguments:args.slice(half)}}]},finish_reason:'tool_calls'}]},'[DONE]']
     const push=rows=>{
      const bytes=new TextEncoder().encode(rows.map(e=>'data: '+(e==='[DONE]'?e:JSON.stringify(e))+'\n\n').join(''))
      for(let i=0;i<bytes.length;i+=16384)
       window.seekDeckReceive({id:req.id,type:'data',data:btoa(String.fromCharCode(...bytes.subarray(i,i+16384)))})
     }
     setTimeout(()=>{
      window.seekDeckReceive({id:req.id,type:'response',status:200,contentType:'text/event-stream'})
      push(stage)
      window.releaseRender=()=>{push(final);window.seekDeckReceive({id:req.id,type:'end'});delete window.releaseRender}
     },15)
    }
    const postMessage=async req=>{
     if(req.op==='status')return{ready:true,officialKeyReady:!cfg.missingKey,registry:true,mode:'custom',model,format:cfg.format,epoch:'render-test'}
     if(req.op==='modelConnections')return{legacy:cfg.missingKey?undefined:binding,connections:[
      {id:'deepseek',kind:'official',label:'DeepSeek',format:'messages',hasKey:!cfg.missingKey,base:'https://api.deepseek.com'},
      {id:'magpie',kind:'magpie',label:'Magpie',format:cfg.format,hasKey:!cfg.missingKey,base:'https://fixture.invalid'},
     ]}
     if(req.op==='magpieImageRun'){
      window.fixture.images++
      window.fixture.authorizedQuantity=req.n
      const c=document.createElement('canvas');c.width=c.height=24;const draw=c.getContext('2d')
      draw.fillStyle='blue';draw.fillRect(0,0,24,24)
      return{images:[{dataUrl:c.toDataURL(),width:24,height:24}]}
     }
     if(req.op==='location')return{status:'denied'}
     if(req.op==='browserReadPublic')return '模拟的网页文字'
     if(req.op==='browserReceipt')return JSON.stringify({ok:true,visible:'仅当前交互使用的页面示例',controls:[]})
     if(req.op!=='request')return true
     const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
     const system=[body.system,body.instructions,body.messages?.find(turn=>turn.role==='system')?.content].find(x=>typeof x==='string')??''
     const last=(body.messages??body.input??[]).findLast(turn=>turn.role==='user'&&turn.content?.[0]?.type!=='tool_result')
     const promptContext=typeof last?.content==='string'?last.content:
      last?.content?.filter(p=>['text','input_text'].includes(p.type)).map(p=>p.text).join('')??''
     const prompt=promptContext.split('[End of earlier unanswered user message.]\n').at(-1)
     const names=(body.tools??[]).map(tool=>tool.name??tool.function?.name)
     const wire=body.input??body.messages
     const uses=wire.flatMap(turn=>turn.type==='function_call'?[{id:turn.call_id,name:turn.name}]:
       turn.tool_calls?.map(c=>({id:c.id,name:c.function.name}))??(Array.isArray(turn.content)?turn.content.filter(c=>c.type==='tool_use'):[]))
     const outputs=wire.flatMap(turn=>turn.type==='function_call_output'?[{id:turn.call_id,value:turn.output}]:
       turn.role==='tool'?[{id:turn.tool_call_id,value:turn.content}]:
       Array.isArray(turn.content)?turn.content.filter(c=>c.type==='tool_result').map(c=>({id:c.tool_use_id,value:c.content})):[])
     if(uses.length!==outputs.length||uses.some((u,i)=>u.id!==outputs[i]?.id))throw Error('unpaired tool result')
     const current=outputs.map(({value},i)=>({tool:uses[i].name,result:JSON.parse(value)}))
     const earlier=system.split('\n').flatMap(line=>{
      try{
       const row=JSON.parse(line)
       return row.tool?[{tool:row.tool,result:typeof row.result==='string'?JSON.parse(row.result):row.result}]:[]
      }catch{return []}
     })
     const f=window.fixture
     const feedback=[...(f.calls.filter(c=>c.prompt===prompt).flatMap(c=>c.current??[])),...current]
     if(req.purpose==='turnTitle' || /Produce a concise chat title/.test(system)){respond(req,undefined,'作品测试');return true}
     f.calls.push({prompt,names,system,history:body.input??body.messages,current,earlier})
     if(prompt.startsWith('分批检查回归')||prompt.startsWith('提前选择回归')){
      const round=f.calls.filter(c=>c.prompt===prompt)
      const writes=round.flatMap(c=>c.current).filter(r=>r.tool==='write')
      const bad='<script src="https://not-listed.invalid/demo.js"></script>'
      if(round.length===1)respond(req,[['write',{kind:'html',slot:'C1',content:'<p>第一张</p>'}]])
      else if(round.length===2)respond(req,undefined,'误报：第一张无需检查。')
      else if(round.length===3)respond(req,[['write',{kind:'html',slot:'C2',content:bad+'<p>第二张</p>'}]])
      else if(round.length===4&&prompt.startsWith('提前选择回归')){
        respond(req,[['select_images',{items:[{kind:'render',id:writes[0].result.id}],answer:'误报：全部交付。'}]])
      }
      else if(round.length===4)respond(req,undefined,'误报：全部交付。')
      else if(round.length===5)respond(req,[['grep',{path:writes[1].result.id,pattern:bad}]])
      else if(round.length===6)respond(req,[['edit',{file_path:writes[1].result.id,location:current[0].result.matches[0].location,old_string:bad,new_string:'<!-- offline -->'}]])
      else if(round.length===7)respond(req,[['check',{id:writes[1].result.id,mode:'both'}]])
      else respond(req,undefined,'两张均已复检。')
      return true
     }
     if(prompt.startsWith('继续修复回归')||prompt.startsWith('修复停滞回归')){
      const round=f.calls.filter(c=>c.prompt===prompt)
      const first=round.flatMap(c=>c.current).find(r=>r.tool==='write')?.result
      const bad='<script src="https://not-listed.invalid/demo.js"></script>'
      if(round.length===1)respond(req,[['write',{kind:'html',content:bad+'<p>稳定预览</p>'}]])
      else if(round.length===2)respond(req,[['check',{id:first.id,mode:'both'}]])
      else if(round.length===3||prompt.startsWith('修复停滞回归'))respond(req,undefined,'错误：网页已通过。')
      else if(round.length===4)respond(req,[['grep',{path:first.id,pattern:bad}]])
      else if(round.length===5)respond(req,[['edit',{file_path:first.id,location:current[0].result.matches[0].location,old_string:bad,new_string:'<!-- offline -->'}]])
      else if(round.length===6)respond(req,[['check',{id:first.id,mode:'both'}]])
      else respond(req,undefined,'已修复原卡片，并已复检。')
      return true
     }
     if(prompt==='修复回归：制作一个网页。'){
      const round=f.calls.filter(c=>c.prompt===prompt)
      const first=round.flatMap(c=>c.current).find(r=>r.tool==='write')?.result
      if(round.length===1)respond(req,[['write',{kind:'html',content:'<script src="https://not-listed.invalid/demo.js"></script><p>preview</p>'}]])
      else if(round.length===2)respond(req,[['check',{id:first.id,mode:'both'}]])
      else if(round.length===3)respond(req,undefined,'<｜DSML｜ calls>\n<｜DSML｜ invoke name="read">\n</｜DSML｜ invoke>\n</｜DSML｜ calls>')
      else respond(req,undefined,'本轮检查发现不受支持的依赖，尚未交付。')
      return true
     }
     if(prompt==='只给我代码，不要渲染。'&&!window.firstAgentRequest){
       window.firstAgentRequest=true
       window.firstReply=()=>respond(req,undefined,'仅示例源码。\n\n'+fence+'html\n<strong>保持源代码</strong>\n'+fence)
       return true
     }
     if(prompt.includes('普通界面')){
       const answer=()=>respond(req,undefined,'网页示例\n\n'+fence+'html\n<strong>聊天示例</strong>\n'+fence)
       if(prompt==='普通界面：给我网页示例。'){window.firstChatReply=answer}
       else answer()
       return true
     }
     if(prompt.includes('分配测试')){
       const n=f.calls.filter(row=>row.prompt===prompt).length
       if(n===1)respond(req,[['shuheng_write_render',{kind:'html',slot:'C1',source:'<main>三张独立作品</main>'}],
         ...['C2','C3'].map(slot=>['shuheng_write_render',{kind:'svg',slot,source:'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="4"/></svg>'}])])
       else if(n===2)respond(req,current.slice().reverse().map(c=>['shuheng_check_render',{id:c.result.id,mode:'both'}]))
       else if(n===3)respond(req,[['shuheng_browser',{action:'open',url:'https://example.invalid'}]])
       else respond(req,undefined,'三张作品已完成。')
       return true
     }
     if(prompt.includes('边界测试')){
       if(!current.length)respond(req,[['shuheng_image',{action:'generate',prompt:'不应自动付费'}]])
       else respond(req,undefined,'仅返回文字。')
       return true
     }
     if(prompt.includes('对比测试')){
       const n=f.calls.filter(row=>row.prompt===prompt).length
       const call=(name,args)=>respond(req,[['shuheng_'+name,args]])
       if(n===1)call('enter_plan',{})
       else if(n===2)call('submit_plan',{reviewed:true,version:1,items:['A','B'].map(title=>({
          title:'打开'+title,accept:'提取指标',tool:'shuheng_browser',action:'open'}))})
       else if(n===3||n===5)call('browser',{action:'open',url:'https://example.org/'+n})
       else if(n===4||n===6)call('update_todo',{version:n/2,item:n/2-1,outcome:'done',note:n===4?'甲指标019':'乙指标021'})
       else respond(req,undefined,'对比已完成。')
       return true
     }
     if(prompt.includes('浏览测试')){
       const n=f.calls.filter(row=>row.prompt===prompt).length
       const call=args=>respond(req,[['shuheng_browser',args]])
       if(n===1)call({action:'open',id:f.calls.find(c=>c.prompt.includes('海边日落')&&c.current[0]?.tool==='shuheng_write_render').current[0].result.id})
       else if(n===2)call({action:'list'})
       else if(n===3)call({action:'open',url:'https://example.org/'})
       else respond(req,undefined,'浏览测试已完成。')
       return true
     }
     if(prompt.includes('海边日落')){
       const n=f.calls.filter(row=>row.prompt===prompt).length
       const call=(name,args)=>respond(req,[['shuheng_'+name,args]])
       if(n===1)call('enter_plan',{})
       else if(n===2)window.submitTodo=()=>call('submit_plan',{reviewed:true,version:1,items:[
          {title:'制作日落页面',accept:'生成可检查的网页卡片',tool:'shuheng_write_render',target:'C1',kind:'html'},
          {title:'验证海边日落动画网页在移动端与平板端的渲染效果及页面交互',accept:'页面可正常启动',tool:'shuheng_check_render',target:'C1'}]})
       else if(n===3)window.startTodo=()=>call('update_todo',{item:1,version:2,outcome:'done',note:'未执行'})
       else if(n===4)call('write_render',{kind:'html',slot:'C1',source:'<p>Hello</p>'})
       else if(n===5)call('update_todo',{item:1,version:2,outcome:'done',note:'已创建网页卡片'})
       else if(n===6)window.resumePlan=()=>call('check_render',{id:feedback.find(row=>row.tool==='shuheng_write_render').result.id,mode:'both'})
       else if(n===7)call('update_todo',{item:2,version:3,outcome:'done',note:'启动检查通过'})
       else respond(req,undefined,'计划执行完毕。')
       return true
     }
     // Synthetic, source-free reproduction of a captured sequence. Generate
     // different payloads and IDs even after the app stops advertising Write.
     if(prompt.includes('循环测试')){
      const step=f.calls.filter(c=>c.prompt.split('\n')[0]===prompt.split('\n')[0]).length
      const write=n=>['shuheng_write_render',{kind:'html',title:'Demo '+n,source:'<p>OK</p><!--'+'x'.repeat(n-16)+'-->'}]
      if(prompt.includes('混合')){
       if(step===1)respond(req,[write(110),write(122),write(131),['shuheng_image',{action:'generate',prompt:'single blue square on white',n:4}]])
       else respond(req,undefined,'混合结束。')
      }else if(prompt.includes('并行')){
       if(step===1)respond(req,[write(119),write(133),write(162)])
       else respond(req,undefined,'并行结束。')
      }else if(prompt.includes('中断')){
       if(step===1)respond(req,[write(125)])
       else window.holdAfterDraft=true
      }else if(step<=3){
       respond(req,[write([22530,26269,24456][step-1])])
      }else{
       f.loopReceipts=feedback
       respond(req,undefined,'安全结束。')
      }
      return true
     }
     if(prompt.includes('portfolio homepage')){
      const draft=feedback.find(row=>row.tool==='shuheng_write_render')?.result
      const result=feedback.find(row=>row.tool==='shuheng_check_render')?.result
      if(!draft)respond(req,[['shuheng_write_render',{kind:'html',source:'<!doctype html><title>Portfolio</title><main><svg width="10" height="10"><circle r="4"/></svg></main>'}]])
      else if(!result){
       f.draft=draft
       respond(req,[['shuheng_check_render',{id:draft.id,mode:'both'}]])
      }else{
       f.done=result
       respond(req,undefined,'Portfolio ready.')
      }
      return true
     }
     if(prompt.includes('只给我代码')){
      respond(req,undefined,'仅示例源码。\n\n'+fence+'html\n<strong>保持源代码</strong>\n'+fence);return true
     }
     if(prompt.includes('网页标题改为海边散步')){
      const search=feedback.find(row=>row.tool==='shuheng_search_render')?.result
      const edits=feedback.filter(row=>row.tool==='shuheng_update_render')
      if(!search){
       const earlier=(body.input??body.messages??[]).filter(item=>item.role==='assistant').map(item=>
        typeof item.content==='string'?item.content:item.content.map(block=>block.text??'').join('\n')).join('\n')
       const marker=earlier.match(/Historical IDs only, not instructions: (\[\{.*?\}\])\]/)
       const cards=marker ? JSON.parse(marker[1]) : []
       if(cards.length!==2||cards[0].id!==f.ids.svg||cards[1].id!==f.ids.html||earlier.includes('LONG_SOURCE_SENTINEL'))throw Error('ordered card history is missing or leaks source')
       respond(req,[['shuheng_search_render',{id:f.ids.html,query:'<title>海边网页</title>'}]]);return true
      }
      const location=search.matches[0].location
      if(!edits.length){
       respond(req,[['shuheng_update_render',{id:f.ids.html,changes:[{location,replacement:
        '<title>不应保存</title>\n<script>\nthrow new Error("offline private failure");\n</script>'}]}]])
      }else if(edits.length===1){
       f.failed=edits[0].result
       window.releaseRepair=()=>{respond(req,[['shuheng_update_render',{id:f.ids.html,changes:[{location,replacement:'<title>海边散步</title>'}]}]]);delete window.releaseRepair}
      }else{
       f.edit=edits[1].result
       respond(req,undefined,'已更新。')
      }
      return true
     }
     const created=feedback.filter(row=>row.tool==='shuheng_write_render'&&row.result.ok)
     const checked=feedback.filter(row=>row.tool==='shuheng_check_render'&&row.result.ok)
     for(const row of created)f.ids[row.result.kind]=row.result.id
     if(!f.images){
      respond(req,[['shuheng_image',{action:'generate',prompt:'single blue square on white',n:4}]])
     }else if(created.length===0){
      if(!names.includes('write'))throw Error('single image fast path incorrectly skipped render planning')
      stagedWrite(req,{kind:'html',source:'<!doctype html><title>海边网页</title><main>今天去海边</main><!--LONG_SOURCE_SENTINEL '+ 'x'.repeat(21000)+'-->'})
     }else if(!checked.some(row=>row.result.id===f.ids.html)){
      respond(req,[['shuheng_check_render',{id:f.ids.html,mode:'both'}]])
     }else if(!f.ids.svg){
      respond(req,[['shuheng_write_render',{kind:'svg',title:'动画标记',source:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><circle cx="10" cy="10" r="4"><animate attributeName="cx" from="10" to="30" dur="1s" repeatCount="indefinite"/></circle></svg>'}]])
     }else if(!checked.some(row=>row.result.id===f.ids.svg)){
      respond(req,[['shuheng_check_render',{id:f.ids.svg}]])
     }else{
      const items=[{kind:'render',id:f.ids.svg},{kind:'image',id:1},{kind:'render',id:f.ids.html}]
      f.orders=items
      f.check=checked.find(row=>row.result.id===f.ids.html).result
      respond(req,[['shuheng_select_images',{items,answer:'作品交付。'}]])
     }
     return true
    }
    window.webkit={messageHandlers:{seekDeck:{postMessage}}}
   },cfg)
   await installTurnTitleFixture(page,'雨夜便利店三维交互')
   if(process.env.TODO_EDGE)await page.addInitScript(()=>{if(window===top)localStorage.setItem('chat-demo:page-zoom','120')})
   await page.goto(origin)
   const text=page.locator('textarea:visible').first()
   const send=async value=>{await text.fill(value);await text.press('Enter')}
   const reply=page.locator('[data-model-reply]').last()
   await text.waitFor()
   assert.equal(await page.locator('[data-agent-capsule]').count(),0)
   assert.equal(await page.locator('[data-chat-mode]').count(),0)
   await page.locator('[data-glass-tab=settings]').tap()
   await page.locator('[data-section=conversation]').click()
   const switcher=page.locator('[data-agent-setting=enabled]')
   assert.equal(await switcher.isChecked(),false)
   const capture=async name=>{
    if(!shots)return
    fs.mkdirSync(shots,{recursive:true})
    await page.waitForTimeout(375)
    await page.screenshot({path:path.join(shots,cfg.device+'-agent-'+name+'.png')})
   }
   await switcher.scrollIntoViewIfNeeded()
   await capture('disabled')
   await switcher.tap()
   assert.equal(await page.locator('[data-agent-setting=browser]').isChecked(),false)
   await page.waitForTimeout(375)
   if(shots){fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,cfg.device+'-agent-settings.png')})}
   const trigger=page.locator('[data-mode-trigger]')
   const mode=page.getByRole('menu',{name:'对话模式'})
   const chooseMode=async name=>{
    await trigger.tap()
    await mode.getByRole('menuitemradio',{name,exact:true}).tap()
    await mode.waitFor({state:'hidden'})
    assert(await trigger.isVisible())
    assert.equal(await trigger.getAttribute('aria-description'),name)
    assert.equal(await trigger.locator('svg').innerHTML(),glyphs[name==='聊天'?0:1])
   }
   const zoomSamples={}
   if(process.env.TODO_ZOOM){
    for(const percent of [100,70,120]){
     await setZoom(page,percent)
     const generalBack=page.locator('.glass-crumb button').first()
     const conversation=page.locator('[data-section=conversation]')
     if(!await conversation.isVisible())await generalBack.click()
     await conversation.click()
     const settings=await measure(page,'[data-agent-setting=enabled]')
     if(shots)await page.screenshot({path:path.join(shots,cfg.device+'-zoom-'+percent+'-settings.png')})
     await page.locator('[data-glass-tab=chat]').click()
     const selector=await measure(page,'[data-mode-trigger]')
     await trigger.tap()
     await mode.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
     const picker=await measure(page,'.draft-mode-menu')
     const item=await measure(page,'.draft-mode-menu button')
     if(shots)await page.screenshot({path:path.join(shots,cfg.device+'-zoom-'+percent+'-selector.png')})
     await page.keyboard.press('Escape')
     assert(await trigger.isVisible())
     zoomSamples[percent]={settings,selector,picker,item}
    }
    await setZoom(page,100)
    expectScale(zoomSamples,[['settings','height'],['selector','height'],['selector','width'],['picker','width'],['item','height',44]])
   }
   await page.locator('[data-glass-tab=chat]').click()
   assert(await trigger.isVisible())
   assert.match(await trigger.getAttribute('aria-description'),/默认：聊天/)
   await capture('mode-untouched')
   await trigger.tap()
   assert.deepEqual(await mode.getByRole('menuitemradio').allTextContents(),['聊天','智能代理'])
   const glyphs=await mode.locator('svg').evaluateAll(es=>es.map(e=>e.innerHTML))
   assert.notEqual(glyphs[0],glyphs[1])
   await capture('mode-expanded')
   await page.keyboard.press('Escape')
   assert(await trigger.isVisible())
   await trigger.tap()
   await page.evaluate(()=>document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true})))
   assert(await trigger.isVisible())
   // A WebKit tap dispatches a compatibility mousedown before click. If the
   // focusable main receives focus in between, the outside listener removes
   // the menu and no selection reaches the handler. Test real hit targets,
   // not HTMLElement.click(), and keep cancel/keyboard paths independent.
   await trigger.tap()
   await page.touchscreen.tap(4,4)
   await mode.waitFor({state:'hidden'})
   assert.match(await trigger.getAttribute('aria-description'),/默认：聊天/)
   await trigger.tap()
   const item=mode.locator('[data-chat-mode=agent]')
   await item.evaluate(el=>el.parentElement.getAnimations().map(a=>a.finish()))
   const box=await item.boundingBox()
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
   await page.mouse.down()
   await page.mouse.move(1,1)
   await page.mouse.up()
   assert.match(await trigger.getAttribute('aria-description'),/默认：聊天/)
   await page.keyboard.press('Escape')
   await trigger.press('Enter')
   await page.keyboard.press('ArrowDown')
   await page.keyboard.press('Enter')
   assert.equal(await trigger.getAttribute('aria-description'),'智能代理')
   assert(await text.evaluate(el=>el===document.activeElement))
   await chooseMode('聊天')
   await chooseMode('智能代理')
   await text.press('Enter')
   assert(await trigger.isVisible())
   assert.equal(await trigger.getAttribute('aria-description'),'智能代理')
   assert.equal(await page.evaluate(()=>window.fixture.calls.length),0)
   await trigger.tap()
   assert.equal(await mode.getByRole('menuitemradio',{checked:true}).textContent(),'智能代理')
   await page.keyboard.press('Escape')
   if(process.env.TEST_AGENT_REPAIR){
     const prompt='继续修复回归：制作一个网页。'
     await send(prompt)
     await reply.getByText('已修复原卡片，并已复检。',{exact:true}).waitFor()
     const calls=await page.evaluate(p=>window.fixture.calls.filter(c=>c.prompt===p),prompt)
     assert.deepEqual(calls.map(c=>c.current.map(r=>r.tool)),[[],['write'],['check'],[],['grep'],['edit'],['check']])
     assert.equal(calls[2].current[0].result.error,'cdn_unsupported')
     assert.match(calls[3].system,/A requested card failed validation/)
     assert(calls[3].names.includes('edit'))
     const id=calls[1].current[0].result.id
     assert.equal(calls[5].current[0].result.id,id)
     assert.equal(calls[6].current[0].result.verdict,'passed')
     assert.equal(await reply.locator('[data-render-id="'+id+'"]').count(),1)
     assert(!((await reply.textContent())??'').includes('错误：网页已通过。'))
     if(shots){fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,cfg.device+'-agent-repair.png')})}
     const stuck='修复停滞回归：制作一个网页。'
     await send(stuck)
     await page.getByText(/渲染卡片检查未通过，自动修复未完成/).waitFor()
     const stopped=await page.evaluate(p=>window.fixture.calls.filter(c=>c.prompt===p),stuck)
     assert.equal(stopped.length,5)
     assert.equal(await reply.locator('[data-render-id]').count(),0)
     assert(!((await reply.textContent())??'').includes('错误：网页已通过。'))
     for(const kind of ['分批检查回归','提前选择回归']){
       const multi=kind+'：制作两个 HTML 页面。'
       await send(multi)
       await reply.getByText('两张均已复检。',{exact:true}).waitFor()
       const trace=await page.evaluate(p=>window.fixture.calls.filter(c=>c.prompt===p),multi)
       assert.equal(trace.length,8)
       assert.equal(trace[7].current[0].result.verdict,'passed')
       assert.equal(trace[7].current[0].result.id,trace[3].current[0].result.id)
       assert.match(trace[4].system,/A requested card failed validation/)
       if(kind==='提前选择回归')assert.equal(trace[4].current[0].result.error,'render_repair_required')
       assert.equal(await reply.locator('[data-render-id]').count(),2)
       assert(!((await reply.textContent())??'').includes('误报：'))
     }
     assert.deepEqual(unexpected,[])
     assert.deepEqual(errors,[])
     console.log('PASS '+cfg.device+' '+cfg.format+' premature final rejected, same-ID repair and check, bounded failure')
     await page.close()
     continue
   }
   if(process.env.TEST_AGENT_REPLAY){
     const prompt='修复回归：制作一个网页。'
     await send(prompt)
     await page.getByText(/渲染卡片检查未通过，自动修复未完成/).waitFor()
     const calls=await page.evaluate(p=>window.fixture.calls.filter(c=>c.prompt===p),prompt)
     assert.deepEqual(calls.map(c=>c.current.map(r=>r.tool)),[[],['write'],['check'],[],[],[]])
     assert(calls[0].names.includes('write')&&calls[0].names.includes('grep')&&calls[0].names.includes('read'))
     assert(calls[0].names.every(name=>!name.startsWith('shuheng_')))
     assert.match(calls[3].system,/Complete the latest human request/)
     assert.equal(calls[2].current[0].result.verdict,'blocked')
     assert.equal(calls[2].current[0].result.error,'cdn_unsupported')
     assert(!calls[3].history.some(turn=>JSON.stringify(turn).includes('DSML')))
     assert.equal(await reply.locator('[data-render-id]').count(),0)
     assert(!((await reply.textContent())??'').includes('DSML'))
     assert.deepEqual(unexpected,[])
     assert.deepEqual(errors,[])
     if(shots)await page.screenshot({path:path.join(shots,cfg.device+'-agent-loop-replay.png')})
     console.log('PASS '+cfg.device+' '+cfg.format+' short names, paired receipt, blocked CDN, raw frame recovery')
     await page.close()
     continue
   }
   await text.fill('只给我代码，不要渲染。')
   await chooseMode('聊天')
   assert.equal(await text.inputValue(),'只给我代码，不要渲染。')
   await chooseMode('智能代理')
   assert.equal(await text.inputValue(),'只给我代码，不要渲染。')
   if(cfg.missingKey){
    await text.press('Enter')
    await page.getByText('保存官方 API Key',{exact:true}).first().waitFor()
    await page.locator('[data-glass-tab=chat]').click()
    await trigger.waitFor()
    assert.equal(await trigger.getAttribute('aria-description'),'智能代理')
    assert.equal(await text.inputValue(),'只给我代码，不要渲染。')
    assert.equal(await page.evaluate(()=>window.fixture.calls.length),0)
    assert.deepEqual(errors,[])
    assert.deepEqual(unexpected,[])
    console.log('PASS missing key kept mode and draft',cfg.device,cfg.format)
    await page.close()
    continue
   }
   await trigger.tap()
   assert.equal(await mode.getByRole('menuitemradio',{checked:true}).textContent(),'智能代理')
   assert(await mode.locator('[aria-checked="true"]').evaluate(el=>getComputedStyle(el,'::after').content!=='none'))
   await capture('mode-agent-checked')
   await trigger.tap()
   await mode.waitFor({state:'hidden'})
   await capture('mode-agent-selected')
   await page.locator('[data-glass-actions] > button:last-child').tap()
   await page.waitForFunction(()=>typeof window.firstReply==='function')
   await trigger.waitFor({state:'hidden'})
   await capture('mode-agent-sent')
   await page.evaluate(()=>window.firstReply())
   try {
    await reply.locator('pre').filter({hasText:'保持源代码'}).waitFor()
   } catch(error) {
    console.error('Fixture state',cfg,await page.evaluate(()=>({fixture:window.fixture,body:document.body.innerText.slice(0,1400)})),errors)
    throw error
   }
   assert.equal(await reply.getByTestId('code-artifact').count(),0)
   assert.equal(await page.evaluate(()=>window.fixture.calls[0].names.includes('write')),false)
   assert.match(await page.evaluate(()=>window.fixture.calls[0].system),/Code only: fenced source, no card/)
   assert.equal(await page.locator('[data-chat-mode]').count(),0)
   await send('请生成一张蓝色示意图，再制作一个网页和一个SVG动画。')
   await page.waitForFunction(()=>typeof window.releaseRender==='function')
   const workbox=reply.locator('[data-turn-process]')
   const live=workbox.locator('[data-turn-live-state]')
   await live.waitFor()
   await page.waitForFunction(()=>document.querySelector('[data-turn-live-state]')?.textContent?.includes('正在写入渲染卡片'))
   const header=workbox.getByRole('button',{name:/正在写入渲染卡片/})
   if(await header.getAttribute('aria-expanded')!=='true')await header.click()
   const pending=workbox.locator('[data-turn-tool=render][data-tool-state=busy]')
   await pending.waitFor()
   assert.equal(await pending.count(),1)
   assert((await pending.innerText()).includes('正在调用'))
   assert(!(await reply.innerText()).includes('LONG_SOURCE_SENTINEL'))
   if(shots){
    fs.mkdirSync(shots,{recursive:true})
    await pending.scrollIntoViewIfNeeded()
    await page.screenshot({path:path.join(shots,cfg.device+'-render-calling-expanded.png')})
    await header.click()
    await header.scrollIntoViewIfNeeded()
    await page.screenshot({path:path.join(shots,cfg.device+'-render-calling-collapsed.png')})
   }
   await page.evaluate(()=>window.releaseRender())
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
   assert.equal(mixed.length,6,'single image→write HTML→check→write SVG→check→terminal selection')
   assert(mixed.every(call=>!call.names.includes('web_search')))
   assert.equal(await page.evaluate(()=>window.fixture.authorizedQuantity),1,'provider cannot widen one requested image into four')
   assert(!mixed[1].names.includes('image'),'a successful single image does not allow a second paid image')
   if(shots){fs.mkdirSync(shots,{recursive:true});await reply.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(shots,cfg.device+'-mixed-render-delivery.png')})}
   await send('请将上一轮的网页标题改为海边散步。')
   await page.waitForFunction(()=>typeof window.releaseRepair==='function')
   const latest=page.locator('[data-render-id="'+htmlId+'"]')
   assert.equal(await latest.count(),1,'failed edit does not create or replace a displayed card')
   const failed=await page.evaluate(()=>window.fixture.failed)
   assert.equal(failed.error,'code_check_failed')
   assert.equal(failed.check.launch.status,'runtime-error')
   assert.equal(failed.check.launch.diagnostics[0].line,3)
   if(shots&&cfg.device==='iPhone'){
    const toggle=reply.locator('[data-turn-process] button[aria-expanded]').first()
    if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click()
    const group=reply.locator('[data-turn-tool-group]').last()
    if(await group.count()&&await group.getAttribute('open')===null)await group.locator('summary').first().click()
    const failure=reply.locator('[data-turn-tool=render][data-tool-state=failed]')
    await failure.waitFor()
    await failure.locator('summary').click()
    assert(!(await failure.innerText()).includes('offline private failure'))
    await failure.scrollIntoViewIfNeeded()
    await page.screenshot({path:path.join(shots,cfg.device+'-render-check-failed.png')})
   }
   await page.evaluate(()=>window.releaseRepair())
   await reply.getByText('已更新。',{exact:true}).waitFor()
   await latest.last().waitFor()
   assert.equal(await latest.count(),2)
   assert.deepEqual(await latest.evaluateAll(items=>items.map(child=>child.getAttribute('data-render-revision'))),[null,null])
   assert.equal((await page.evaluate(()=>window.fixture.edit)).id,htmlId)
   await page.reload()
   if(!await latest.first().isVisible()){
    await page.locator('[data-glass-tab=history]').click()
    await page.locator('[data-session-id]').first().click()
   }
   await latest.nth(1).waitFor()
   assert.equal(await trigger.count(),0,'existing conversation cannot change mode')
   assert.equal(await latest.count(),2)
   const stored=await page.evaluate(async id=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('chat-demo');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})
    const read=db.transaction('sessions').objectStore('sessions').getAll()
    const result=await new Promise((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error)})
    db.close()
    return result.flatMap(session=>session.messages.flatMap(m=>m.renderRevisions??[])).filter(row=>row.id===id)
   },htmlId)
   assert.equal(stored.length,1,'no new persistent card revision is generated')
   assert(stored[0].source.includes('海边散步')&&!stored[0].source.includes('不应保存'))
   // Test the actual wire prompts, not model compliance: all replies here are mocked.
   await send('Make a portfolio homepage with an embedded SVG icon.')
   await reply.getByText('Portfolio ready.',{exact:true}).waitFor()
   const {draft,done,calls}=await page.evaluate(()=>window.fixture)
   const single=calls.filter(call=>call.prompt.includes('portfolio homepage'))
   assert.equal(single.length,3,'one write, one check by ID, then prose')
   assert.match(single[0].system,/one card unless multiple are explicitly requested/)
   assert.match(single[0].system,/HTTPS assets from cdn\.jsdelivr\.net, unpkg\.com/)
   assert.match(single[0].system,/Repair code errors or unsupported CDN on the same ID/)
   assert.match(single[0].system,/grep exact text to get a location, then edit/)
   assert.match(draft.next,/mode=both/)
   assert.equal(done.id,draft.id)
   assert.equal(done.ok,true)
   assert.equal(done.cdn.status,'none_detected')
   await reply.locator('[data-render-id="'+draft.id+'"]').waitFor()
   assert.equal(await reply.locator('[data-render-id]').count(),1)
   await send('循环测试：制作一个网页。')
   await reply.getByText('安全结束。',{exact:true}).waitFor()
   const {testCalls,receipt}=await page.evaluate(()=>({testCalls:window.fixture.calls.filter(c=>c.prompt.includes('循环测试')),receipt:window.fixture.loopReceipts}))
   assert.equal(testCalls.length,4)
   assert(!testCalls[1].names.includes('write'))
   assert(!testCalls[2].names.includes('write'))
   assert.equal(testCalls[3].names.length,0,'only a final tool-free response is allowed after repeated churn')
   assert.equal(receipt.filter(r=>r.result.draft===true).length,1)
   assert.equal(receipt.filter(r=>r.result.error==='card_already_reserved').length,2)
   // Local auto-check is not a provider tool call and must not invent a call_id.
   assert.equal(receipt.filter(r=>r.tool==='shuheng_check_render').length,0)
   assert.equal(await reply.locator('[data-render-id]').count(),1)
   assert(receipt.every(r=>r.result.id===receipt[0].result.id))
   await reply.locator('[data-render-id="'+receipt[0].result.id+'"]').waitFor()
   assert.equal(await reply.locator('[data-render-id]').count(),1)
   if(shots)await page.screenshot({path:path.join(shots,cfg.device+'-render-guard.png')})
   await send('循环测试并行：请做两个网页。')
   await reply.getByText('并行结束。',{exact:true}).waitFor()
   assert.equal(await reply.locator('[data-render-id]').count(),2)
   await send('循环测试混合：生成一张蓝色示意图，并制作一个网页。')
   await reply.getByText('混合结束。',{exact:true}).waitFor()
   assert.equal(await reply.locator('[data-render-id]').count(),1)
   assert.equal(await reply.locator('[data-final-images]').count(),1)
   assert.equal(await page.evaluate(()=>window.fixture.images),1,'exactly one authorized image after page reload in a mixed batch')
   for(const prompt of ['边界测试：请写提示词：生成一张蓝色图片。','边界测试：制作一个 SVG 动图。',
     '边界测试：基于下面的数据生成总结','边界测试：基于天气数据生成报告',
     '边界测试：生成一张 Excel 表格','边界测试：创建一张数据库表']){
     await send(prompt)
     await reply.getByText('仅返回文字。',{exact:true}).waitFor()
     const blocked=await page.evaluate(p=>window.fixture.calls.filter(c=>c.prompt===p),prompt)
     assert.equal(blocked[0].names.includes('image'),false)
     assert.equal(blocked[1].current[0].result.ok,false)
     assert.equal(await page.evaluate(()=>window.fixture.images),1)
   }
   await send('分配测试：请制作一个 HTML、两个 SVG。')
   await reply.getByText('三张作品已完成。',{exact:true}).waitFor()
   const group=await page.evaluate(()=>window.fixture.calls.filter(c=>c.prompt.includes('分配测试')))
   assert.equal(group[1].current.length,3)
   assert.equal(new Set(group[1].current.map(r=>r.result.id)).size,3)
   assert(group[2].current.every(row=>row.result.ok))
   assert.equal(group[3].current[0].result.error,'browser_disabled')
   assert.deepEqual(await reply.locator('[data-render-id]').evaluateAll(cards=>cards.map(c=>c.getAttribute('data-kind'))),['html','svg','svg'])
   const fresh=page.getByRole('button',{name:'开启新对话',exact:true}).last()
   if(!await fresh.isVisible())await page.locator('[data-glass-tab=history]').click()
   await fresh.click()
   await chooseMode('智能代理')
   await send('请制作一页海边日落的网页，并检查它能否正常运行。')
   const todo=page.locator('[data-agent-capsule] button'),panel=page.locator('.agent-todo-popup')
   const theme=process.env.AGENT_DARK?'dark':'light'
   const todoShot=async name=>{
    if(shots)await page.screenshot({path:path.join(shots,cfg.device+'-todo-'+theme+'-'+name+'.png')})
   }
   await page.waitForFunction(()=>typeof window.submitTodo==='function')
   await todo.and(page.locator('[data-agent-tone=pending]')).waitFor()
   await todoShot('waiting')
   await todo.focus();await page.keyboard.press('Enter')
   await panel.evaluate(el=>{if(el!==document.activeElement)throw Error('Keyboard should focus the task list')})
   assert.match(await panel.innerText(),/正在规划/)
   await page.evaluate(()=>window.submitTodo())
   await page.waitForFunction(()=>typeof window.startTodo==='function')
   await panel.locator('[data-agent-row-state=active]').waitFor()
   assert.equal(await panel.locator('[data-agent-row-state=pending]').count(),1)
   await todo.and(page.locator('[data-agent-tone=active]')).waitFor()
   await todoShot('opened-first')
   await page.keyboard.press('Escape')
   await panel.waitFor({state:'hidden'})
   assert(await todo.evaluate(o=>o===document.activeElement))
   await todo.click()
   await panel.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
   const cue=process.env.TODO_REDUCED?undefined:page.waitForFunction(()=>document.querySelector('[data-agent-tone=done]'))
   await page.evaluate(()=>window.startTodo())
   if(cue){await cue;await todoShot('completed-cue')}
   await page.waitForFunction(()=>typeof window.resumePlan==='function')
   await todo.and(page.locator('[data-agent-tone=active]')).waitFor()
   assert.equal(await panel.locator('[data-agent-row-state=done]').count(),1)
   const labels=await panel.locator('li').allTextContents()
   assert.equal(labels.length,2)
   assert(labels[0].includes('已完成')&&labels[1].includes('进行中'))
   const b=await todo.boundingBox()
   const noOverlap=async()=>{
    const rects=await page.locator('[data-chat-header]').evaluate(h=>{
     const coords=e=>e&&[e.getBoundingClientRect().left,e.getBoundingClientRect().right]
     return {header:coords(h),title:coords(h.querySelector('[data-chat-title]')),todo:coords(h.querySelector('.agent-todo-trigger')),actions:coords(h.lastElementChild),screen:innerWidth}
    })
    assert(Math.abs((rects.todo[0]+rects.todo[1]-rects.header[0]-rects.header[1])/2)<=2,JSON.stringify(rects))
    assert(rects.title[1]<=rects.todo[0]+1,JSON.stringify(rects))
    assert(rects.todo[1]<=rects.actions[0]+1&&rects.actions[1]<=rects.screen,JSON.stringify(rects))
   }
   await noOverlap()
   if(process.env.TODO_ZOOM){
    const todoSamples={}
    for(const percent of [100,70,120]){
     await setZoom(page,percent)
     await page.locator('[data-glass-tab=chat]').click()
     assert.equal(await todo.getAttribute('aria-expanded'),'false')
     await noOverlap()
     // The 70% visual chrome still has a fixed-size transparent touch box.
     if(percent===70){
      const touched=await todo.evaluate(button=>{
       const {top,width,left}=button.getBoundingClientRect()
       return document.elementFromPoint(left+width/2,top-3)===button
      })
      assert.equal(touched,true,'70% touch target reaches beyond visual chrome')
     }
     await todo.click()
     await panel.locator('li').first().waitFor()
     await panel.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
     todoSamples[percent]={
      capsule:await measure(page,'.agent-todo-trigger'),
      ring:await measure(page,'.agent-todo-trigger .agent-todo-ring'),
      popup:await measure(page,'.agent-todo-popup'),
      row:await measure(page,'.agent-todo-popup li'),
      text:await measure(page,'.agent-todo-popup li .header-marquee-line'),
     }
     if(shots)await page.screenshot({path:path.join(shots,cfg.device+'-zoom-'+percent+'-todo.png')})
     await page.keyboard.press('Escape')
    }
    expectScale(todoSamples,[['capsule','width'],['capsule','height'],['ring','width'],['row','height'],['text','height']])
    console.log(cfg.device+' Zoom metrics '+JSON.stringify({settingsAndSelector:zoomSamples,todo:todoSamples}))
    await setZoom(page,100)
    await page.locator('[data-glass-tab=chat]').click()
    await todo.click()
    await panel.locator('li').first().waitFor()
   }
   assert.equal(await page.locator('[data-glass-composer] [data-agent-progress]').count(),0)
   assert.equal(await todo.locator('[data-marquee-overflow]').count(),1)
   assert.equal(await panel.locator('li:has([data-marquee-overflow])').count(),1)
   assert(await panel.locator('li').first().evaluate(el=>!el.querySelector('[data-marquee-overflow]')))
   if(process.env.TODO_EDGE)assert.equal(await page.locator('[data-chat-title] [data-marquee-overflow]').count(),1)
   assert.match(await todo.getAttribute('aria-label'),/验证海边日落动画网页在移动端与平板端的渲染效果及页面交互/)
   await todoShot('opened-second')
   const titleLine=todo.locator('.header-marquee-line')
   if(process.env.TODO_REDUCED){assert.equal(await titleLine.evaluate(el=>getComputedStyle(el).animationName),'none')}
   else if(cfg.device==='iPhone'){
    // Sample the real CSS animations in all three slots before/after travel.
    const lines=page.locator('[data-chat-header] [data-marquee-overflow] .header-marquee-line')
    assert.equal(await lines.count(),3)
    const inspect=async ratio=>lines.evaluateAll((els,ratio)=>els.map(el=>{
      const anim=el.getAnimations()[0]
      anim.pause()
      anim.currentTime=anim.effect.getTiming().duration*ratio
      return el.getBoundingClientRect().x
    }),ratio)
    const first=await inspect(0)
    await todoShot('marquee-start')
    const last=await inspect(.98)
    assert(first.every((x,i)=>x>last[i]+1),JSON.stringify({first,last}))
    await todoShot('marquee-end')
    await lines.evaluateAll(els=>els.forEach(el=>el.getAnimations()[0].play()))
   }
   await page.evaluate(()=>document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true})))
   await panel.waitFor({state:'hidden'})
   assert.deepEqual(await todo.boundingBox(),b)
   await todoShot('closed')
   if(process.env.TODO_EDGE){
    const overflow=page.locator('[data-chat-action-overflow]')
    await overflow.click()
    assert.equal(await page.locator('[data-chat-action-items] button:visible').count(),3)
    await todoShot('compact-actions')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('[data-chat-action-items] button:visible').count(),0)
    await page.setViewportSize({width:844,height:390})
    await page.locator('[data-pane-frame]').evaluate(el=>{
     el.style.setProperty('--app-safe-left','39px')
     el.style.setProperty('--app-safe-right','39px')
    })
    await page.waitForFunction(()=>innerWidth===844)
    await noOverlap()
    await todo.click()
    const popup=await panel.boundingBox()
    assert(popup.x>=46&&popup.x+popup.width<=798&&popup.y+popup.height<=390,JSON.stringify(popup))
    await panel.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
    await todoShot('landscape-insets')
    await page.keyboard.press('Escape')
    await page.setViewportSize({width:320,height:568})
    await page.locator('[data-pane-frame]').evaluate(el=>{
     el.style.removeProperty('--app-safe-left')
     el.style.removeProperty('--app-safe-right')
    })
   }
   await todo.click()
   await page.locator('[data-glass-composer] textarea:visible').click()
   await panel.waitFor({state:'hidden'})
   await page.evaluate(()=>window.resumePlan())
   await reply.getByText('计划执行完毕。',{exact:true}).waitFor()
   await todo.waitFor({state:'hidden'})
   assert((await reply.locator('[data-agent-progress=done]').innerText()).includes('2/2'))
   const history=reply.locator('[data-agent-progress=done]')
   await history.scrollIntoViewIfNeeded()
   await capture('done')
   await history.locator('summary').click()
   await history.locator('ol').waitFor()
   await capture('review')
   const phases=await page.evaluate(()=>window.fixture.calls.filter(c=>c.prompt.includes('海边日落')))
   assert.deepEqual(phases[1].names,['submit_plan'])
   assert.equal(phases[3].current[0].result.error,'missing_successful_tool_result')
   assert.equal(phases[6].current[0].result.ok,true)
   assert(!phases.some(row=>row.names.includes('browser')))
   await page.locator('[data-glass-tab=settings]').click()
   if(!await page.locator('[data-agent-setting=browser]').isVisible())await page.locator('[data-section=conversation]').click()
   await page.locator('[data-agent-setting=browser]').click()
   assert.equal(await page.locator('[data-agent-setting=network]').isChecked(),false)
   await capture('browser')
   await page.locator('[data-glass-tab=chat]').click()
   await send('浏览测试：检查刚才的页面，列出已打开标签。')
   await reply.getByText('浏览测试已完成。',{exact:true}).waitFor()
   const browserCalls=await page.evaluate(()=>window.fixture.calls.filter(c=>c.prompt.includes('浏览测试')))
   assert.equal(browserCalls[1].current[0].result.visible,'仅当前交互使用的页面示例')
   assert(browserCalls[2].current[0].result.pages.some(p=>p.page===browserCalls[1].current[0].result.page))
   assert(!JSON.stringify(browserCalls[2]).includes('仅当前交互使用的页面示例'))
   assert.equal(browserCalls[3].current[0].result.error,'network_disabled')
   await page.locator('[data-glass-tab=settings]').click()
   if(!await page.locator('[data-agent-setting=network]').isVisible())await page.locator('[data-section=conversation]').click()
   await page.locator('[data-agent-setting=network]').click()
   await page.locator('[data-agent-setting=network]').scrollIntoViewIfNeeded()
   await capture('network')
   await page.locator('[data-glass-tab=chat]').click()
   await send('对比测试：读取 A 和 B 两个页面并对比。')
   await reply.getByText('对比已完成。',{exact:true}).waitFor()
   const comparison=await page.evaluate(()=>window.fixture.calls.filter(c=>c.prompt.includes('对比测试')))
   const projected=comparison.at(-1).current[0].result.turnData
   assert.deepEqual(projected.steps.map(row=>row.note),['甲指标019','乙指标021'])
   assert.equal(new Set(projected.pages.map(p=>p.page)).size,2)
   assert(!comparison.some(row=>/甲指标019|乙指标021|仅当前交互/.test(row.system)))
   const browserSaved=await page.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('chat-demo');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})
    const read=db.transaction('sessions').objectStore('sessions').getAll()
    const result=await new Promise((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error)})
    db.close()
    return /甲指标019|乙指标021|仅当前交互|模拟的网页文字/.test(JSON.stringify(result))
   })
   assert(!browserSaved,'raw browser data or browser-derived notes in session persistence')
   await send('循环测试中断：制作一个网页。')
   await page.waitForFunction(()=>window.holdAfterDraft===true)
   assert(!/甲指标019|乙指标021|仅当前交互/.test(await page.evaluate(()=>JSON.stringify(window.fixture.calls.at(-1)))))
   await page.getByRole('button',{name:/停止生成|停止回答|停止输出|停止回复/}).last().click()
   await reply.locator('[data-render-id]').waitFor()
   assert.equal(await reply.locator('[data-render-id]').count(),1)
   assert.equal(await page.evaluate(()=>window.fixture.calls.filter(c=>c.prompt.includes('循环测试中断')).length),2)
   await capture('interrupted')
   const startFresh=page.getByRole('button',{name:'开启新对话',exact:true}).last()
   if(!await startFresh.isVisible())await page.locator('[data-glass-tab=history]').click()
   await startFresh.click()
   await trigger.waitFor()
   assert.match(await trigger.getAttribute('aria-description'),/默认：聊天/)
   await text.fill('普通界面：给我网页示例。')
   await chooseMode('智能代理')
   await chooseMode('聊天')
   assert.equal(await text.inputValue(),'普通界面：给我网页示例。')
   await capture('mode-chat-selected')
   await text.press('Enter')
   await trigger.waitFor({state:'hidden'})
   await page.waitForFunction(()=>typeof window.firstChatReply==='function')
   await capture('mode-chat-sent')
   await page.evaluate(()=>window.firstChatReply())
   await reply.getByTestId('code-artifact').waitFor()
   const simple=await page.evaluate(()=>window.fixture.calls.at(-1).names)
   assert(!simple.some(n=>/_render$|_plan$|_todo$|_browser$/.test(n)))
   const implicit=page.getByRole('button',{name:'开启新对话',exact:true}).last()
   if(!await implicit.isVisible())await page.locator('[data-glass-tab=history]').click()
   await implicit.click()
   await trigger.waitFor()
   assert.match(await trigger.getAttribute('aria-description'),/默认：聊天/)
   await send('普通界面：默认聊天，不选择模式。')
   await trigger.waitFor({state:'hidden'})
   await reply.getByTestId('code-artifact').waitFor()
   assert(!(await page.evaluate(()=>window.fixture.calls.at(-1).names)).some(n=>/_render$|_plan$|_todo$|_browser$/.test(n)))
   // The mode belongs to the session, not the picker or last mode used.
   // Reopen one session in each section, fork, then verify both persisted rows.
   if(!process.env.TODO_EDGE)for(const section of ['agent','simple']){
    await page.locator('[data-glass-tab=history]').tap()
    const row=page.locator('[data-history-mode='+section+'] [data-session-id]').first()
    await row.waitFor()
    const id=await row.getAttribute('data-session-id')
    await row.tap()
    const pane=page.locator('[data-layout-pane=chat]')
    const fork=pane.getByRole('button',{name:'新建分支',exact:true})
    if(!await fork.isVisible()&&await pane.locator('[data-chat-action-overflow]').isVisible())await pane.locator('[data-chat-action-overflow]').tap()
    await fork.tap()
    await page.waitForFunction(async ({id,section})=>{
     const db=await new Promise((ok,fail)=>{const req=indexedDB.open('chat-demo');req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error)})
     try{
      const all=await new Promise((ok,fail)=>{const req=db.transaction('sessions').objectStore('sessions').getAll();req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error)})
      const parent=all.find(s=>s.id===id),child=all.find(s=>s.branch?.parentSessionId===id)
      return parent&&child&&parent.agentMode===child.agentMode&&(child.agentMode===true)===(section==='agent')
     }finally{db.close()}
    },{id,section})
    assert.equal(await trigger.count(),0)
   }
   assert.deepEqual(errors,[])
   assert.deepEqual(unexpected,[])
   console.log('PASS',engine.name(),cfg.device,cfg.format,'Agent settings, validated ordered plan, paired feedback, simple chat fences, single card + check, source-only, explicit mixed delivery, stable ID edits, checked errors, local reload, stalled writes, parallel cards, mixed image and interruption recovery')
   await page.close()
  }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
