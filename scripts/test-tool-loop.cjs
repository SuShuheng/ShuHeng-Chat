const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath, out] = process.argv.slice(2)
const root = path.resolve(assets)
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2', '.ttf':'font/ttf' }
const server = http.createServer((req,res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const p = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!p.startsWith(root+path.sep) || !fs.statSync(p).isFile()) { res.writeHead(404).end(); return }
    res.writeHead(200, {'Content-Type': mime[path.extname(p)] || 'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  } catch { res.writeHead(404).end() }
})
;(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await chromium.launch({executablePath,headless:true})
 try{
  for(const fixture of [
   {device:'iPhone',provider:'deepseek',format:'messages',w:390,h:844,limit:3},
   {device:'iPad',provider:'magpie',format:'completions',w:1024,h:768,limit:2},
   {device:'iPad',provider:'custom',format:'responses',w:1024,h:768,limit:3},
   {device:'iPhone',provider:'magpie',format:'completions',w:390,h:844,limit:30,parallel:true},
   {device:'iPad',provider:'custom',format:'responses',w:1024,h:768,limit:30,publicPrompt:true},
   {device:'iPad',provider:'magpie',format:'completions',w:1024,h:768,limit:4,image:true,imagePrompt:'请先生成一张红色样图，然后再生成一张蓝色样图。',imageCount:2},
   {device:'iPad',provider:'magpie',format:'completions',w:1024,h:768,limit:4,image:true,imagePrompt:'先解释构图，然后生成一张海报。',imageCount:1},
   {device:'iPad',provider:'magpie',format:'completions',w:1024,h:768,limit:4,image:true,imagePrompt:'先生成一张封面样图，再生成一份产品文案样例。',imageCount:1},
  ]){
   const phone=fixture.device==='iPhone'
   const page=await browser.newPage({viewport:{width:fixture.w,height:fixture.h},locale:'zh-CN',hasTouch:true,isMobile:phone,
    userAgent:phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15'})
   page.setDefaultTimeout(fixture.limit===30?30000:9000)
   const errors=[];page.on('pageerror',e=>errors.push(e.message))
   await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
   await installTurnTitleFixture(page)
   await page.addInitScript(cfg=>{
    localStorage.setItem('chat-demo:locale','zh-CN')
    const model=cfg.provider==='deepseek'?'deepseek-flash':'fixture/model'
    const binding={connectionId:cfg.provider,modelId:model}
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:binding,favorites:[binding],directory:{[cfg.provider]:[{id:model,efforts:['low']}]},manual:{},efforts:{}}))
    window.searchCalls=[];window.modelCalls=[];window.imageCalls=[]
    const emit=(req,payload,isStream=true)=>{
      const json=isStream?payload.map(x=>'data: '+(x==='[DONE]'?x:JSON.stringify(x))+'\n\n').join(''):JSON.stringify(payload)
      const data=btoa(String.fromCharCode(...new TextEncoder().encode(json)))
      setTimeout(()=>{
       window.seekDeckReceive({id:req.id,type:'response',status:200,contentType:isStream?'text/event-stream':'application/json'})
       window.seekDeckReceive({id:req.id,type:'data',data})
       window.seekDeckReceive({id:req.id,type:'end'})
      },20)
    }
    window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
     if(req.op==='status')return{ready:true,officialKeyReady:true,registry:true,mode:'official',model:'deepseek-flash',format:'messages',epoch:'q'}
     if(req.op==='modelConnections')return{legacy:binding,connections:[
       {id:'deepseek',kind:'official',label:'DeepSeek',format:'messages',hasKey:true,base:'https://api.deepseek.com'},
       {id:'magpie',kind:'magpie',label:'Magpie',format:'completions',hasKey:true,base:'https://magpie.example'},
       {id:'custom',kind:'custom',label:'Custom',format:'responses',hasKey:true,base:'https://custom.example'},
     ]}
     if(req.op==='magpieImageRun'){
      window.imageCalls.push(req)
      const c=document.createElement('canvas');c.width=c.height=24
      const ctx=c.getContext('2d');ctx.fillStyle=window.imageCalls.length===1?'red':'blue';ctx.fillRect(0,0,24,24)
      return{images:[{width:24,height:24,dataUrl:c.toDataURL()}]}
     }
     if(req.op==='location')return{status:'denied'}
     if(req.op!=='request')return true
     const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
     if(['magpieSearch','deepSeekSearch'].includes(req.purpose)){
      const n=window.searchCalls.push({purpose:req.purpose,question:body.question})
      const url='https://example.com/result-'+n
      if(req.purpose==='magpieSearch')emit(req,[{jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:'1. 资料 '+n+' — '+url+'\n单次独立检索结果'}]}}])
      else emit(req,{type:'message',model:'deepseek-flash',content:[
        {type:'server_tool_use',name:'deepseek_web_search',input:{action:'search',queries:[body.question]}},
        {type:'web_search_tool_result',content:[{type:'web_search_result',url,title:'资料 '+n,snippet:'单次独立检索结果'}]},
      ]},false)
      return true
     }
     const n=window.modelCalls.push(body)
     const names=(body.tools??[]).map(t=>t.name??t.function?.name)
     const select=cfg.image&&cfg.imageCount===2&&names.includes('shuheng_select_images')&&!names.includes('shuheng_image')
     const tool=select?'shuheng_select_images':cfg.image?'shuheng_image':cfg.publicPrompt&&n===1?'shuheng_get_system_prompt':'shuheng_web_search'
     const args=select?{ids:[2],answer:'循环完成。'}:cfg.image?{action:'generate',prompt:n===1?'create first red sample':'create second blue sample'}:
       tool==='shuheng_get_system_prompt'?{}:{query:'继续查证资料 '+n}
     if(cfg.parallel&&n===1){
       const tool_calls=Array.from({length:31},(_,index)=>({index,id:'parallel_'+index,
         function:{name:tool,arguments:JSON.stringify({query:'并行查询 '+(index+1)})}}))
       emit(req,[{model,choices:[{delta:{tool_calls},finish_reason:'tool_calls'}]},'[DONE]'])
       return true
     }
     const wants=names.includes(tool)&&!JSON.stringify(body).includes('无需搜索，只回复我收到。')
     if(req.format==='messages')emit(req,[{type:'message_start',message:{id:req.id,model}},
      {type:'content_block_start',index:0,content_block:wants?{type:'tool_use',name:tool,id:'call_'+n,input:args}:{type:'text',text:'循环完成。'}},
      {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:wants?'tool_use':'end_turn'}},{type:'message_stop'}])
     else if(req.format==='completions')emit(req,[{model,choices:[{delta:wants?{tool_calls:[{index:0,id:'call_'+n,function:{name:tool,arguments:JSON.stringify(args)}}]}:{content:'循环完成。'},finish_reason:wants?'tool_calls':'stop'}]},'[DONE]'])
     else emit(req,wants?[
      {type:'response.output_item.added',output_index:0,item:{type:'function_call',call_id:'call_'+n,name:tool,arguments:JSON.stringify(args)}},
      {type:'response.completed',response:{model,status:'completed',output:[{type:'function_call',call_id:'call_'+n,name:tool,arguments:JSON.stringify(args)}]}},
     ]:[{type:'response.output_text.delta',delta:'循环完成。'},{type:'response.completed',response:{model,status:'completed'}}])
     return true
    }}}}
   },fixture)
   await page.goto(origin)
   if(phone)await page.getByRole('button',{name:'打开边栏',exact:true}).click()
   await page.getByRole('button',{name:'设置',exact:true}).click()
   await page.getByRole(phone?'button':'tab',{name:'对话',exact:true}).click()
   const advanced=page.getByTestId('conversation-advanced')
   await advanced.getByText('高级',{exact:true}).click()
   const limit=advanced.getByRole('combobox',{name:'单次对话工具调用次数上限'})
   assert.equal(await limit.inputValue(),'4')
   await limit.selectOption(String(fixture.limit))
   assert.equal(await page.evaluate(()=>localStorage.getItem('chat-demo:tool-limit')),String(fixture.limit))
   if(out && !fixture.image&&fixture.provider!=='custom')await page.screenshot({path:path.join(out,fixture.device+'-Tool-Limit.png')})
   await page.keyboard.press('Escape')
   if(phone)await page.getByRole('button',{name:'收起边栏',exact:true}).click()
   if(!fixture.image)await page.getByRole('button',{name:'智能搜索',exact:true}).click()
   const input=page.locator('textarea:visible').first()
   await input.fill(fixture.image?fixture.imagePrompt:'帮我查证绿色通勤的公开资料。')
   await input.press('Enter')
   await page.getByText('循环完成。',{exact:true}).waitFor()
   const counts=await page.evaluate(()=>({search:window.searchCalls,models:window.modelCalls,images:window.imageCalls.length}))
   if(fixture.image){
     assert.equal(counts.images,fixture.imageCount)
     assert.equal(counts.search.length,0)
   }else{
     const searchCount=fixture.limit-(fixture.publicPrompt?1:0)
     assert.equal(counts.search.length,searchCount)
     assert.equal(new Set(counts.search.map(r=>r.question)).size,searchCount)
     if(fixture.publicPrompt){
       assert(counts.models[0].tools.some(t=>t.name==='shuheng_get_system_prompt'))
       assert.match(counts.models[1].instructions,/"tool":"shuheng_get_system_prompt","result":"You are the assistant selected by the user in ShuHeng Chat\."/)
       assert(counts.models.slice(1).every(m=>!m.tools?.some(t=>t.name==='shuheng_get_system_prompt')))
       assert.equal(counts.models.length,31,'30 calls then one tool-free completion')
     }
     if(fixture.parallel){
       assert.equal(counts.models.length,2,'one parallel batch then one tool-free completion')
       assert.equal(counts.search.at(-1).question,'并行查询 30')
     }
     assert(counts.search.every(r=>r.purpose===(fixture.provider==='magpie'?'magpieSearch':'deepSeekSearch')))
     assert.equal(counts.images,0)
     assert(JSON.stringify(counts.models.at(-1)).includes('https://example.com/result-'+searchCount))
   }
   assert((counts.models.at(-1).tools??[]).every(t=>fixture.image&&['shuheng_select_images','shuheng_get_system_prompt'].includes(t.name??t.function?.name)))
   if(fixture.imageCount===2)assert((counts.models.at(-1).tools??[]).some(t=>(t.name??t.function?.name)==='shuheng_select_images'))
   assert.equal((counts.models[0].tools??[]).length>0,true)
   assert(!JSON.stringify(counts.models[0]).includes('Web search references'))
   assert(!counts.search.some(r=>r.question.includes('帮我查证绿色通勤的公开资料。')))
   if(!fixture.image){
     await input.fill('无需搜索，只回复我收到。')
     await input.press('Enter')
     await page.getByText('循环完成。',{exact:true}).nth(1).waitFor()
     assert.equal(await page.evaluate(()=>window.searchCalls.length),fixture.limit-(fixture.publicPrompt?1:0),'no tool call means no outbound search')
   }
   assert.deepEqual(errors,[])
   console.log('PASS',fixture.provider,fixture.format,fixture.image?fixture.imageCount+' authorized image call(s)':'repeated search','limit',fixture.limit)
   await page.close()
  }
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
