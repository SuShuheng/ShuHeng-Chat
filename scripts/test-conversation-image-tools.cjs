const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [root, executablePath, out] = process.argv.slice(2)
const visionHistory = process.env.IMAGE_CHAT_VISION === '1'
const android = process.env.IMAGE_CHAT_ANDROID === '1'
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2' }
const server = http.createServer((req,res) => {
  try {
    const url = new URL(req.url,'http://localhost')
    const p = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)))
    if (!p.startsWith(path.resolve(root)+path.sep) || !fs.statSync(p).isFile()) return res.writeHead(404).end()
    res.writeHead(200, {'Content-Type': mime[path.extname(p)] || 'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  } catch { res.writeHead(404).end() }
})

;(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 let browser
 try {
  const origin='http://127.0.0.1:'+server.address().port
  browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  for(const format of ['messages','completions','responses']){
   const page=await browser.newPage({viewport:format==='messages'?{width:390,height:844}:{width:1024,height:768}})
   const errors=[]
   page.on('pageerror',e=>errors.push(e.message))
   await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
   await installTurnTitleFixture(page, '图片验收')
   await page.addInitScript(({format,visionHistory,android})=>{
    // Start image-only scenarios with the user's saved opt-out. Combined search is exercised separately.
    for(const key of ['chat-demo:search','chat-demo:custom-deepseek-search']){
      if(localStorage.getItem(key)===null)localStorage.setItem(key,'false')
    }
    window.seekDeckAndroid=android
    const target=format==='messages'&&!visionHistory?'deepseek':'other'
    const model=target==='deepseek'?'deepseek-v4-pro':'test/chat'
    const bd={connectionId:target,modelId:model}
    localStorage.setItem('chat-demo:locale','zh-CN')
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:bd,favorites:[bd],manual:{},efforts:{},directory:visionHistory?{other:[{id:model,supportsVision:true}]}:{}}))
    window.images=[]
    window.chat=[]
    const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIEkAAAAASUVORK5CYII='
    window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
      if(req.op==='status')return{ready:true,epoch:'fixture',registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages'}
      if(req.op==='modelConnections')return{connections:[
        {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
        {id:'other',kind:'custom',label:'Custom',base:'https://example.invalid/v1',format,hasKey:true},
        {id:'magpie',kind:'magpie',label:'Magpie',base:'https://magpie.example.invalid/v1',format:'completions',hasKey:true}
      ],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
      if(req.op==='publicPricing')throw Error('offline fixture')
      if(req.op==='location')return{status:'denied'}
      if(req.op==='prepareVisionFile') return ['QUJDRA==']
      if(req.op==='magpieImageRun'){
        window.images.push(req)
        if(window.unknownImage){ window.unknownImage=false; throw Error('image-outcome-uncertain') }
        await new Promise(r=>setTimeout(r,100))
        const images=Array.from({length:req.n},(_,i)=>{
          const cv=document.createElement('canvas');cv.width=24;cv.height=24
          const ctx=cv.getContext('2d');ctx.fillStyle='rgb('+((window.images.length*53)%256)+','+((i*103)%256)+',120)';ctx.fillRect(0,0,24,24)
          return {dataUrl:cv.toDataURL()||png,width:24,height:24}
        })
        ;(window.results??=[]).push(images)
        return {images,usage:{input_tokens:19,output_tokens:27,total_tokens:46}}
      }
      if(req.op!=='request')return true
      const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
      const narration=JSON.stringify(body.messages??body.input).includes('[App image tool result:')
      const toolNames=(body.tools??[]).map(t=>t.name??t.function?.name)
      if(narration && toolNames.includes('shuheng_image')&&!window.allowOrdinaryImageLoop) throw Error('ordinary narration may not regenerate images')
      const denial='目前无法生成第二组图片：本轮没有可用的图片生成工具。等图片生成工具可用时，我可以继续制作。'
      if(narration && window.denialFixture) {
        const context=JSON.stringify(body)
        if(!context.includes('Trusted application image receipt')||context.includes('Interpret the latest request as a new image task'))
          throw Error('post-image phase lost receipt or retained the new-call instruction')
      }
      if(narration && window.failNarration) throw Error('offline narration fixture')
      const recovery=JSON.stringify(body).includes('Application tool results')
      const responseText=narration?(window.denialFixture==='guard'&&JSON.stringify(body).includes('No additional image call was executed')?
        denial+'\n\n保留这段正文。\n\n```html\n<p>例：没有可用的图片生成工具</p>\n```':window.denialFixture==='simple'?denial:'对话模型已为你完成图像任务。'):
        recovery && JSON.stringify(body).includes('limit of four')?'Magpie 单次最多请求 4 张图片，请调整数量。':
        recovery?'工具没有返回图片，请先确认结果。':'这是普通回复。'
      const hasTool=Boolean(body.tools?.find(t=>(t.name??t.function?.name)==='shuheng_image'))
      const msg=JSON.stringify((body.messages??body.input).filter(t=>t.role==='user').at(-1)?.content)
      const blockedDuplicate=narration&&window.denialFixture==='guard'&&toolNames.includes('shuheng_web_search')&&!JSON.stringify(body).includes('No additional image call was executed')
      const tool=blockedDuplicate||hasTool&&(/生成 [27] 张|第 2 张|第 2 轮|User explicitly requests|中下的位置|修正测试/.test(msg))
      window.chat.push({body,available:hasTool,tool,narration,recovery,toolNames,blockedDuplicate})
      const id=req.id
      const reply=(type,add={})=>window.seekDeckReceive({type,id,...add})
      const data=(frames)=>reply('data',{data:btoa(String.fromCharCode(...new TextEncoder().encode(frames.map(f=>'data: '+(f==='[DONE]'?f:JSON.stringify(f))+'\n\n').join(''))))})
      const oldTarget=msg.includes('第 2 轮')
      const implicit=msg.includes('中下的位置')
      const correction=msg.includes('修正测试')
      const isEdit=msg.includes('第 2 张')||oldTarget||implicit||correction
      const args=JSON.stringify({action:isEdit?'edit':'generate',prompt:isEdit?'Change the background':'Make a sticker page.',...(isEdit?
        {source:oldTarget?999:implicit||correction?(correction&&!recovery?999:window.results.flat().length):2}:{n:1,size:'1:1'})})
      const name='shuheng_image'
      const reject=msg.includes('拒绝时')
      setTimeout(()=>{
        reply('response',{status:200,contentType:'text/event-stream'})
        if(format==='messages'){
          data([{type:'message_start',message:{id,model}},
          ...(tool?[{type:'content_block_start',index:0,content_block:{type:'tool_use',name,id:'call_a',input:{}}},
            {type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args.slice(0,16)}},
            {type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:args.slice(16)}},
            {type:'content_block_stop',index:0}]:[{type:'content_block_start',index:0,content_block:{type:'text',text:responseText}},{type:'content_block_stop',index:0}]),
          {type:'message_delta',delta:{stop_reason:reject?'refusal':tool?'tool_use':'end_turn',title:'图片验收',stop_sequence:null}},
          {type:'message_stop'}])
        }else if(format==='completions'){
          data(tool?[{id,model,choices:[{delta:{tool_calls:[{index:0,id:'call_a',function:{name,arguments:args.slice(0,20)}}]}}]},
           {id,model,choices:[{delta:{tool_calls:[{index:0,function:{arguments:args.slice(20)}}]},finish_reason:reject?'content_filter':'tool_calls'}]},'[DONE]']
           :[{id,model,choices:[{delta:{content:responseText},finish_reason:'stop'}]},'[DONE]'])
        }else{
          data(tool?[{type:'response.created',response:{id,model}},
           {type:'response.output_item.added',output_index:0,item:{id:'it_1',call_id:'call_a',type:'function_call',name,arguments:''}},
           {type:'response.function_call_arguments.delta',output_index:0,delta:args.slice(0,10)},
           {type:'response.function_call_arguments.delta',output_index:0,delta:args.slice(10)},
           {type:reject?'response.incomplete':'response.completed',response:{id,model,incomplete_details:reject?{reason:'max_output_tokens'}:undefined}}]
           :[{type:'response.output_text.delta',delta:responseText},{type:'response.completed',response:{id,model}}])
        }
        reply('end')
      },35)
      return true
    }}}}
   },{format,visionHistory,android})
   await page.goto(origin)
   const composer=page.locator('textarea:visible').first()
   const send=async t=>{await composer.fill(t);await composer.press('Enter')}
   await send('如何生成一张海报？')
   await page.getByText('这是普通回复。',{exact:true}).waitFor()
   assert.equal(await page.evaluate(()=>window.chat[0].available),true)
   assert.equal(await page.evaluate(()=>window.chat[0].tool),false)
   assert.equal(await page.evaluate(()=>window.images.length),0)
   await send('生成 2 张正方形贴纸页，1:1。')
   await page.locator('[data-image-job-state=complete]').first().waitFor()
   const firstImageReply=page.locator('[data-conversation-message]').filter({has:page.locator('[data-image-job-state=complete]')}).first()
   const narration=firstImageReply.locator('.ds-assistant-message-main-content')
   await narration.getByText('对话模型已为你完成图像任务。',{exact:true}).waitFor()
   const order=await firstImageReply.evaluate(node => {
     const text=node.querySelector('.ds-assistant-message-main-content')
     const image=node.querySelector('[data-image-job-state]')
     return Boolean(text.compareDocumentPosition(image)&Node.DOCUMENT_POSITION_FOLLOWING)
   })
   assert(order,'same-message assistant prose must be above the generated image')
   const route=await page.evaluate(()=>window.chat.find(x=>x.narration))
   assert(route && !route.tool)
   if(visionHistory) assert(JSON.stringify(route.body).includes('QUJDRA=='))
   else assert(!JSON.stringify(route.body).includes('QUJDRA=='))
   assert.deepEqual(await page.evaluate(()=>window.images.map(x=>[x.model,x.n,x.size,x.source])),[['codex/gpt-image-2',2,'1:1',undefined]])
   await page.getByRole('button',{name:'本轮 API 用量与费用',exact:true}).last().click()
   const bill=page.getByRole('dialog',{name:'本轮 API 用量与费用'})
   await bill.getByText('图片生成 · codex/gpt-image-2',{exact:true}).waitFor()
   await bill.getByRole('button',{name:'关闭',exact:true}).click()
   await send('把第 2 张图改成黄色背景，照片尺寸改成 768x1024。')
   await page.locator('[data-image-job-state=complete]').nth(1).waitFor()
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(1).waitFor()
   assert.equal(await page.evaluate(()=>window.images[1].size),'768x1024')
   assert.match(await page.evaluate(()=>window.images[1].source),/^data:image\/png;base64,/)
   if (!visionHistory) assert(!await page.evaluate(()=>JSON.stringify(window.chat).includes('data:image/')))
   await send('描述刚才的贴纸图和改图结果。')
   await page.getByText('这是普通回复。',{exact:true}).nth(1).waitFor()
   const inspection=await page.evaluate(()=>window.chat.at(-1))
   const inspected=JSON.stringify(inspection.body.messages??inspection.body.input)
   assert(!inspection.tool,'a question about an image must not trigger image generation')
   assert(inspected.includes('Image tool generated 2')&&inspected.includes('Image tool edited 1'), 'keep image-only rounds in text history')
   if(visionHistory) {
     assert(inspected.includes('Historical image-tool output 2 of 2'))
     assert(inspected.includes('Historical image-tool output 1 of 1'))
     const pixels=(inspection.body.messages??inspection.body.input).flatMap(turn=>Array.isArray(turn.content)?turn.content:[]).filter(p=>['image','input_image','image_url'].includes(p.type))
     assert.equal(pixels.length,4,'two originals, edit result and selected legacy reference')
     assert(pixels.every(p=>JSON.stringify(p).includes('QUJDRA==')))
   } else assert(!inspected.includes('QUJDRA==')&&!inspected.includes('data:image/'))
   await send('生成 7 张风景图')
   await page.getByText(/Magpie 单次最多请求 4 张图片/).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),2)
   await send('图像生成')
   await page.getByText('这是普通回复。',{exact:true}).nth(2).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),2)
   assert.equal(await page.locator('[data-image-command]').count(),0)
   assert.equal(await page.evaluate(()=>window.chat.at(-1).available),false,'bare image label is never a tool command')
   await composer.fill('/图像生成 紫色山景')
   await page.locator('[data-image-command]').first().waitFor()
   assert.equal(await composer.inputValue(),'紫色山景')
   await composer.press('Enter')
   await page.locator('[data-image-job-state=complete]').nth(2).waitFor()
   const explicit=await page.evaluate(()=>({last:window.chat.filter(x=>!x.narration).at(-1),image:window.images.at(-1)}))
   assert(JSON.stringify(explicit.last.body).includes('User explicitly requests'))
   assert.equal(explicit.image.prompt,'Make a sticker page.')
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(2).waitFor()
   await send('把第 2 轮的第 1 张图背景改成蓝色。')
   await page.locator('[data-image-job-state=complete]').nth(3).waitFor()
   const selected=await page.evaluate(()=>({
     chosen:window.images.at(-1).source,
     expected:window.results[0][0].dataUrl,recent:window.results[2][0].dataUrl,
   }))
   assert.equal(selected.chosen,selected.expected,'pinned older round image wins over a wrong planner source index')
   assert.notEqual(selected.chosen,selected.recent)
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(3).waitFor()
   await page.evaluate(()=>{window.failNarration=true})
   await send('/图像生成 失败正文测试')
   await page.locator('[data-image-job-state=complete]').nth(4).waitFor()
   await page.getByText('图片已返回，但对话模型未完成正文回复。',{exact:true}).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),5,'failure in the narration never re-executes the image tool')
   await page.evaluate(()=>{window.failNarration=false})
   await send('把上一张图改成浅蓝色。修正测试')
   // The explicit text wins; test a rejected implicit reference separately below.
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(4).waitFor()
   await send('帮我给中下的位置补充一个新的贴纸吧，修正测试')
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(5).waitFor()
   const fixed=await page.evaluate(()=>({repair:window.chat.find(x=>x.recovery&&x.available), requests:window.images.length,
     selected:window.images.at(-1).source, expected:window.results.at(-2)[0].dataUrl}))
   assert(fixed.repair?.tool,'a failed source lookup must go back to the same model with a corrected tool call available')
   assert.equal(fixed.selected,fixed.expected)
   assert.equal(fixed.requests,7,'a preflight rejection must not send a duplicate billed image job')
   await page.evaluate(()=>{window.unknownImage=true})
   await send('/图像生成 结果未知测试')
   await page.getByText('工具没有返回图片，请先确认结果。',{exact:true}).waitFor()
   const unknown=await page.evaluate(()=>({n:window.images.length,last:window.chat.at(-1)}))
   assert.equal(unknown.n,8,'an uncertain dispatch must not be repeated')
   assert.equal(unknown.last.available,false)
   assert.equal(unknown.last.recovery,true)
   // A new explicit paid request must still reach the planner in the same chat.
   // The fixture selects a tool for this follow-up only if it receives the intent marker.
   await send('再生成一套灯笼贴纸。')
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(6).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),9)
   await send('Now please generate another set of cloud stickers.')
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(7).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),10)
   await send('请不要再生成贴纸。')
   await page.getByText('这是普通回复。',{exact:true}).nth(3).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),10,'a negative request is not given an explicit image marker')
   await send('再生成一套灯笼贴纸需要多少钱？')
   await page.getByText('这是普通回复。',{exact:true}).nth(4).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),10,'a pricing question is not given an explicit image marker')
   let ordinaryCount=5
   for (const prompt of [
     '再生成一套灯笼贴纸的方案，不要真的生成。',
     '重新画一张贴纸，但别调用工具。',
     "Now generate another sticker only if it's free.",
     'Generate another list of sticker ideas.',
     "Generate another sticker if it's free.",
     'Generate another sticker prompt.',
     '再生成一张海报的方案。',
     'Now generate another sticker idea.',
     '再生成一套灯笼贴纸的创意文案。',
     "Now generate another sticker only when it's free.",
   ]) {
     await send(prompt)
     await page.waitForFunction(p=>JSON.stringify(window.chat.at(-1)?.body).includes(p),prompt)
     await page.getByText('这是普通回复。',{exact:true}).nth(ordinaryCount++).waitFor()
     const recent=await page.evaluate(()=>window.chat.at(-1))
     assert.equal(recent.available,false,'non-executable continuation never exposes a paid tool')
     assert(!JSON.stringify(recent.body).includes('User explicitly requests'))
   }
   assert.equal(await page.evaluate(()=>window.images.length),10)
   await send('再生成一套灯笼贴纸。')
   await page.getByText('对话模型已为你完成图像任务。',{exact:true}).nth(8).waitFor()
   assert.equal(await page.evaluate(()=>window.images.length),11,'a fresh message with identical wording is eligible again')
   await page.locator('[data-glass-tab=settings]').click()
   await page.locator('[data-section=tools]').click()
   const group=page.getByTestId('search-enabled-group')
   await group.locator('summary').click()
   const search=group.getByRole('switch').nth(format==='messages'&&!visionHistory?0:1)
   if(!await search.isChecked())await search.check()
   assert.equal(await search.isChecked(),true,'reproduce the reported search-enabled image loop')
   await page.locator('[data-glass-tab=chat]').click()
   const from=await page.evaluate(()=>{window.denialFixture='simple';return window.chat.length})
   await send('再生成一组')
   let final=page.locator('[data-model-reply]').last()
   await final.getByText('已生成 1 张图片。',{exact:true}).waitFor()
   await final.locator('[data-image-job-state=complete]').waitFor()
   assert.equal(await final.getByText(/目前无法生成第二组图片/).count(),0)
   const stages=await page.evaluate(i=>window.chat.slice(i),from)
   assert.equal(stages.length,2,'short repeat uses one planning request and one narration; no extra loop')
   assert.ok(stages[0].available&&stages[0].toolNames.includes('shuheng_web_search'))
   assert.deepEqual(stages[1].toolNames,['shuheng_select_images'])
   assert.equal(await page.evaluate(()=>window.images.length),12)
   if(out&&(format==='responses'||format==='messages')){
     fs.mkdirSync(out,{recursive:true})
     await final.scrollIntoViewIfNeeded()
     await page.screenshot({path:path.join(out,'image-loop-'+(android?'android-'+format:format==='messages'?'iphone':'ipad')+'.png')})
   }
   const secondFrom=await page.evaluate(()=>{window.denialFixture='guard';return window.chat.length})
   await send('再生成一套灯笼贴纸，加入彩色背景。')
   final=page.locator('[data-model-reply]').last()
   await final.getByText('已生成 1 张图片。',{exact:true}).waitFor()
   await final.getByText('保留这段正文。',{exact:true}).waitFor()
   await final.locator('.md-code-block').filter({hasText:'没有可用的图片生成工具'}).waitFor()
   assert.equal(await final.locator('[data-testid="code-artifact"]').count(),0,'ordinary markup remains code')
   assert.equal(await final.getByText(/目前无法生成第二组图片/).count(),0)
   assert.equal(await page.evaluate(()=>window.images.length),13,'duplicate proposal did not generate or charge again')
   const guarded=await page.evaluate(i=>window.chat.slice(i),secondFrom)
   assert.equal(guarded.filter(x=>x.blockedDuplicate).length,1)
   assert.equal(guarded.filter(x=>x.available).length,1)
   await page.evaluate(()=>{window.denialFixture=false})
   await send('复述代码结构，不要生成。')
   await page.locator('[data-model-reply]').last().getByText('这是普通回复。',{exact:true}).waitFor()
   assert.match(await page.evaluate(()=>JSON.stringify(window.chat.at(-1).body)),/<p>例：没有可用的图片生成工具<\/p>/u,
     'fenced HTML remained in the saved discussion context')
   assert.deepEqual(errors,[])
   console.log('PASS '+(android?'Android':'iOS')+' '+format+': tool wire/stream, guard, count, image context, usage and edit dimensions; vision gated by model')
   await page.close()
  }
 } finally {if(browser)await browser.close();server.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
