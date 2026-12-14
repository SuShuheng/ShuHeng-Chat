const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const http=require('node:http'), path=require('node:path'), fs=require('node:fs')
const [assetDir, executablePath, out]=process.argv.slice(2)
const root=path.resolve(assetDir)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'}
const server=http.createServer((req,res)=>{
  try {
    const pathname=new URL(req.url,'http://localhost').pathname
    const p=path.resolve(root,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)))
    if(!p.startsWith(root+path.sep)||!fs.statSync(p).isFile())return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':mime[path.extname(p)]||'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  }catch{return res.writeHead(404).end()}
})
;(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const origin='http://127.0.0.1:'+server.address().port
 let browser
 try {
  browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  for(const cfg of [
    {name:'iPhone',width:390,height:844,locale:'zh-CN',dark:false,target:'deepseek',inset:34},
    {name:'iPad',width:1180,height:820,locale:'zh-CN',dark:true,target:'magpie',inset:20},
    {name:'iPhone-Magpie',width:390,height:844,locale:'zh-CN',dark:false,target:'magpie',gateway:true,inset:34},
    {name:'iPad-Magpie',width:1180,height:820,locale:'zh-CN',dark:true,target:'magpie',gateway:true,inset:20},
    {name:'Android-Magpie',width:393,height:852,locale:'zh-CN',dark:false,target:'magpie',gateway:true},
    {name:'iPhone-en',width:320,height:740,locale:'en-US',dark:false,target:'custom'},
    {name:'iPhone-zh-TW',width:390,height:844,locale:'zh-TW',dark:true,target:'deepseek'},
    {name:'iPhone-landscape',width:844,height:390,locale:'zh-CN',dark:false,target:'deepseek',inset:21},
  ]){
   const page=await browser.newPage({viewport:{width:cfg.width,height:cfg.height},deviceScaleFactor:2,locale:cfg.locale,colorScheme:cfg.dark?'dark':'light',hasTouch:true,isMobile:cfg.name.startsWith('iPhone'),userAgent:cfg.name.startsWith('iPhone')?
     'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15'})
   const errors=[]
   page.on('pageerror',e=>errors.push(e.message))
   await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
   await installTurnTitleFixture(page, '晚餐灵感')
   await page.addInitScript(({target,locale,gateway})=>{
    localStorage.setItem('chat-demo:locale',locale)
    const bound={connectionId:target,modelId:target==='deepseek'?'deepseek-flash':target==='magpie'?'openai/gpt-demo':'test/demo'}
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:bound,favorites:[bound],manual:{},efforts:{},
      directory:{magpie:[{id:'openai/gpt-demo',label:'GPT Demo',contextLimit:100000}],custom:[{id:'test/demo',contextLimit:10000}]}}))
    window.wire=[]
    window.mockRequests=0
    window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
      if(req.op==='status') return {ready:true,registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages',epoch:'qa'}
      if(req.op==='modelConnections') return {legacy:{connectionId:'deepseek',modelId:'deepseek-flash'},connections:[
        {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
        {id:'magpie',kind:'magpie',label:'Magpie',base:'https://gateway.example',format:'completions',hasKey:true},
        {id:'custom',kind:'custom',label:'Custom',base:'https://provider.example',format:'completions',hasKey:true},
      ]}
      if(req.op==='providerBudget'){
        window.wire.push([req.connectionId,req.modelId,Object.keys(req).sort()])
        if(gateway) {
          if(window.unlimitedQuota)return {kind:'magpie',status:'available',scope:'gateway-key',unlimited:true,checkedAt:Date.now()}
          if(window.failQuota) return {kind:'magpie',status:'unavailable',reason:window.failQuota}
          return {kind:'magpie',status:'available',scope:'gateway-key',checkedAt:Date.now(),quotas:[
            {label:'month',unit:'USD',limit:30,remaining:29.83,usedPercent:0.567,resetAt:Date.now()+86400000},
            {label:'days',windowDays:3,unit:'tokens',limit:50000,remaining:40000,usedPercent:20},
            {label:'week',unit:'tokens',limit:100000,remaining:90000,usedPercent:10},
          ]}
        }
        return req.connectionId==='deepseek' ?
          {kind:'deepseek',status:'available',checkedAt:Date.now(),balances:[{currency:'CNY',total:18.42,granted:0,toppedUp:18.42}]} :
          {kind:'magpie',status:'available',scope:'provider',checkedAt:Date.now(),quotas:[
            {label:'5h',usedPercent:0,resetAt:Date.now()+3600000},
            {label:'7d',usedPercent:26,resetAt:Date.now()+86400000},
          ]}
      }
      if(req.op==='publicPricing') throw Error('offline fixture')
      if(req.op==='location') return {status:'denied'}
      if(req.op!=='request') return true
      const id=req.id,n=++window.mockRequests, model=req.target.modelId
      const sent=performance.now()
      const say=(type,extra={})=>window.seekDeckReceive({id,type,...extra})
      const send=(...frames)=>say('data',{data:btoa(String.fromCharCode(...new TextEncoder().encode(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join(''))))})
      const text = n===1 ? (locale==='en-US'?'A good one-pan dinner:':'一份简单的番茄鸡蛋面') : (locale==='en-US'?'Second sample without usage.':'这条回复没有服务商用量。')
      const extra = locale==='en-US'?'\n\nSauté the tomatoes until soft, add water and noodles, then finish with beaten egg.':'\n\n1. 番茄切块炒软，加水煮沸。\n2. 下挂面煮软，淋入打散的蛋液。\n3. 加少许盐和葱花，趁热盛出。'
      setTimeout(()=>{
        say('response',{status:200,contentType:'text/event-stream'})
        if(req.format==='messages') send({type:'message_start',message:{id,model}})
      },25)
      if(target==='deepseek') setTimeout(()=>{
        if(n===1)window.measuredFirst=performance.now()-sent
        send({type:'content_block_start',index:7,content_block:{type:'thinking',thinking:''}},
          {type:'content_block_delta',index:7,delta:{type:'thinking_delta',thinking:'先组织要点。'}})
        setTimeout(()=>send({type:'content_block_delta',index:7,delta:{type:'thinking_delta',thinking:'整理几个可以马上执行的建议。'}},
          {type:'content_block_stop',index:7}),160)
      },150)
      setTimeout(()=>{
        if(target!=='deepseek'&&n===1)window.measuredFirst=performance.now()-sent
        if(req.format==='messages') send({type:'content_block_start',index:0,content_block:{type:'text',text:''}},
          {type:'content_block_delta',index:0,delta:{type:'text_delta',text}})
        else send({id,model,choices:[{delta:{content:text},finish_reason:null}]})
      },target==='magpie'?1170:580)
      setTimeout(()=>{
        if(n===1) {
          if(req.format==='messages')send({type:'content_block_delta',index:0,delta:{type:'text_delta',text:extra}})
          else send({id,model,choices:[{delta:{content:extra},finish_reason:null}]})
        }
      },target==='magpie'?1890:1120)
      setTimeout(()=>{
        if(req.format==='messages'){
          send({type:'content_block_stop',index:0},
           {type:'message_delta',delta:{stop_reason:'end_turn',title:'晚餐灵感'},...(n===1?{usage:{
              input_tokens:30500,cache_read_input_tokens:512,cache_creation_input_tokens:64,output_tokens:56,
              output_tokens_details:{reasoning_tokens:0}}}:{})},{type:'message_stop'})
        }else{
          send({id,model,choices:[{delta:{},finish_reason:'stop'}]},...(n===1?[{choices:[],usage:{
            prompt_tokens:3000,prompt_tokens_details:{cached_tokens:500},completion_tokens:56,completion_tokens_details:{reasoning_tokens:0}}}]:[]))
          say('data',{data:btoa('data: [DONE]\n\n')})
        }
        say('end')
      },target==='magpie'?1970:1200)
      return true
    }}}}
   },cfg)
   await page.goto(origin)
   if(cfg.inset)await page.evaluate(px=>document.documentElement.style.setProperty('--app-safe-bottom',px+'px'),cfg.inset)
   const status=page.locator('[data-chat-status]:visible')
   const composer=page.locator('textarea:visible').first()
   await status.waitFor()
   if(cfg.target==='deepseek') await status.getByText(/18[.]42/).waitFor()
   if(cfg.gateway) await status.getByRole('button',{name:/Magpie 网关额度.*29.83.*30.*40,000.*50,000/}).waitFor()
   else if(cfg.target==='magpie') await status.getByText('5h 100% · 7d 74%',{exact:true}).waitFor()
   if(cfg.target==='custom') assert.equal(await page.evaluate(()=>window.wire.filter(([,model])=>model).length),0)
   await composer.fill(cfg.locale==='en-US'?'Suggest a quick dinner.':'晚饭想吃清淡一点，有什么快手做法？')
   await composer.press('Enter')
   const reply = cfg.locale==='en-US'?'Reply performance':cfg.locale==='zh-TW'?'回覆效能':'回复性能'
   const close = cfg.locale==='en-US'?'Close':cfg.locale==='zh-TW'?'關閉':'关闭'
   const questionButton=page.getByRole('button',{name:reply, exact:true})
   if(cfg.target==='deepseek'){
     const thoughtRate=status.locator('[data-composer-phase=thinking]')
     await thoughtRate.waitFor()
     assert.match(await thoughtRate.innerText(),/^\d+/)
     assert.match(await status.getByRole('button').first().innerText(),/^≈/)
   }
   await questionButton.first().waitFor()
   assert.equal(await status.getByRole('button').count(),3)
   const bounds=await status.evaluate(e=>[e.getBoundingClientRect().width,e.scrollWidth])
   assert(bounds[1] <= bounds[0]+1)
   const geometry=await status.evaluate(el=>[el.getBoundingClientRect().height,
      document.querySelector('[data-pane-frame]').getBoundingClientRect().bottom-el.getBoundingClientRect().bottom])
   assert(geometry[0] > 0 && geometry[1] >= 0,'status stays inside chat pane: '+geometry)
   const rate=await status.locator('[data-composer-phase=turn]').innerText()
   assert(!rate.includes('≈'),'completed turn uses no approximation glyph')
   assert.match(rate,cfg.locale==='en-US'?/\d+.*Tokens\/s/:cfg.locale==='zh-TW'?/\d+.*詞元\/秒/:/\d+.*词元\/秒/)
   if(cfg.target!=='custom') assert.match(await status.getByRole('button').nth(0).innerText(),/^3(\.\d)?%$/)
   const contextLabel=cfg.locale==='en-US'?'Context usage':cfg.locale==='zh-TW'?'上下文用量':'上下文占用'
   const contextPanel=page.getByRole('dialog',{name:contextLabel,exact:true})
   const cacheValues=contextPanel.locator('[data-context-cache] dd')
   await status.getByRole('button').first().click()
   await contextPanel.waitFor()
   assert.deepEqual(await cacheValues.allTextContents(),cfg.target==='deepseek'?['512','30,564','1.6%']:['500','2,500','16.7%'])
   if(out&&cfg.locale==='zh-CN') await page.screenshot({path:path.join(out,'ShuHengChat-'+cfg.name+'-context-cache.png')})
   await contextPanel.getByRole('button',{name:close,exact:true}).click()
   const icon=questionButton.first()
   const billingLabel=cfg.locale==='en-US'?'API usage and cost':cfg.locale==='zh-TW'?'本輪 API 用量與費用':'本轮 API 用量与费用'
   await page.getByRole('button',{name:billingLabel,exact:true}).first().waitFor()
   if(out&&cfg.locale==='zh-CN') await page.screenshot({path:path.join(out,'ShuHengChat-'+cfg.name+'-status.png')})
   await icon.click()
   const dialog=page.getByRole('dialog',{name:reply})
   await dialog.waitFor()
   assert.match(await dialog.locator('dd').nth(0).innerText(),cfg.target==='magpie'?/[1-9].*秒/:cfg.locale==='en-US'?/\d+ ms/:/\d+ 毫秒/)
   const firstString=await dialog.locator('dd').first().innerText()
   const firstMs=parseFloat(firstString.replace(',',''))*(cfg.target==='magpie'?1000:1)
   const observed=await page.evaluate(()=>window.measuredFirst)
   assert(Math.abs(firstMs-observed)<125,'TTFT must match first stream content, not headers or the later body: '+[firstMs,observed])
   assert.notEqual(await dialog.locator('dd').nth(1).innerText(), '—')
   if(out&&cfg.locale==='zh-CN') await page.screenshot({path:path.join(out,'ShuHengChat-'+cfg.name+'-reply-performance.png')})
   await dialog.getByRole('button',{name:close,exact:true}).click()
   await status.getByRole('button').nth(2).click()
   const wallet=page.getByRole('dialog')
   if(cfg.target==='custom') await wallet.getByText('This provider does not support budget lookup here.').waitFor()
   if(cfg.gateway){
     await wallet.getByText(/剩余.*29.83.*30/).waitFor()
     await wallet.getByText('每 3 天',{exact:true}).waitFor()
     await wallet.getByText('每周',{exact:true}).waitFor()
     if(out) await page.screenshot({path:path.join(out,'ShuHengChat-'+cfg.name+'-gateway-budget.png')})
     await page.waitForFunction(()=>window.wire.length>=2)
     await page.evaluate(()=>window.failQuota="transient")
     await wallet.getByRole('button',{name:'刷新额度'}).click()
     await wallet.getByText(/上次可用数据/).waitFor()
     await wallet.getByText(/剩余.*29.83.*30/).waitFor()
     await page.evaluate(()=>window.failQuota="unavailable")
     await wallet.getByRole('button',{name:'刷新额度'}).click()
     await wallet.getByText(/剩余.*29.83.*30/).waitFor({state:'hidden'})
     await page.evaluate(()=>window.unlimitedQuota=true)
     await wallet.getByRole('button',{name:'刷新额度'}).click()
     await wallet.getByText('∞/∞',{exact:true}).waitFor()
     await status.getByText('∞/∞',{exact:true}).waitFor()

   } else if(cfg.target==='magpie'){
     await wallet.getByText('剩余 74%',{exact:true}).waitFor()
     await wallet.getByRole('button',{name:'刷新额度'}).click()
     await page.waitForFunction(()=>window.wire.length>=2)
     if(out) await page.screenshot({path:path.join(out,'ShuHengChat-'+cfg.name+'-provider-budget.png')})
   }
   if(cfg.target==='deepseek'){
     await wallet.getByText(/18[.]42/).first().waitFor()
     if(out&&cfg.locale==='zh-CN') await page.screenshot({path:path.join(out,'ShuHengChat-'+cfg.name+'-provider-budget.png')})
   }
   await wallet.getByRole('button',{name:close,exact:true}).click()
   if(out&&cfg.gateway)await page.screenshot({path:path.join(out,'ShuHengChat-'+cfg.name+'-live-metrics-unlimited.png')})
   await composer.fill(cfg.locale==='en-US'?'Another?':'还有呢？')
   await composer.press('Enter')
   await questionButton.nth(1).waitFor()
   const secondRate=await status.locator('[data-composer-phase=turn]').innerText()
   if(cfg.target==='deepseek')assert.match(secondRate,/^\d+/,'own reasoning phase is measured even if final usage is missing')
   else assert.equal(secondRate,'—','do not reuse an old rate for a single-chunk phase')
   await questionButton.nth(1).click()
   await dialog.locator('dd').nth(1).getByText('—',{exact:true}).waitFor()
   assert.notEqual(await dialog.locator('dd').nth(0).innerText(),'—')
   await dialog.getByRole('button',{name:close,exact:true}).click()
   await status.getByRole('button').first().click()
   await contextPanel.waitFor()
   assert.deepEqual(await cacheValues.allTextContents(),['—','—','—'],'do not show older cache data if the latest request omitted usage')
   assert.deepEqual(errors,[])
   const calls=await page.evaluate(()=>window.wire.filter(([,model])=>model))
   assert(calls.every(([provider,model,keys])=>provider===cfg.target&&Boolean(model)&&JSON.stringify(keys)===JSON.stringify(['connectionId','modelId','op'])))
   console.log('PASS '+cfg.name+': live SSE timing, branch average, usage, quota and missing data')
   await page.close()
  }
 } finally {if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
