const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const {chromium} = require('playwright-core')
const assert=require('node:assert/strict')
const http=require('node:http'), path=require('node:path'), fs=require('node:fs')
const [assetDir, executablePath, out]=process.argv.slice(2)
const root=path.resolve(assetDir)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'}
const server=http.createServer((req,res)=>{
  try {
    const pathname = new URL(req.url,'http://localhost').pathname
    const p=path.resolve(root, '.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)))
    if(!p.startsWith(root+path.sep)||!fs.statSync(p).isFile())return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':mime[path.extname(p)]||'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  }catch{return res.writeHead(404).end()}
})
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+server.address().port
  let browser
  try{
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
    for(const viewport of [{width:390,height:844},{width:1024,height:768},{width:428,height:926,router:true}]){
      const page=await browser.newPage({viewport:{width:viewport.width,height:viewport.height},locale:'zh-CN',isMobile:viewport.width<500,hasTouch:true})
      const errors=[]
      page.on('pageerror', error=>errors.push(error.message))
      await page.route('**/*', route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
      await page.clock.setFixedTime(new Date('2026-12-08T12:52:00+08:00'))
      await installTurnTitleFixture(page)
      await page.addInitScript((router)=>{
        const standard={ready:true, mode:router?'custom':'official', format:'messages',
          model:router?'openai/gpt-5-mini':'deepseek-flash', officialKeyReady:!router, epoch:'qa',base:router?'https://openrouter.ai/api/v1':undefined}
        if(router) localStorage.setItem('chat-demo:official-public-price:v1:openrouter',JSON.stringify({
          fetched:Date.now(), rows:{'openai/gpt-5-mini':{cacheMiss:.25,cacheHit:.025,output:2}}
        }))
        if (location.pathname==='/') window.mockResponses=0
        window.webkit={messageHandlers:{seekDeck:{postMessage:async payload=>{
          if(payload.op==='status') return standard
          if(payload.op==='providerBudget') {window.mockWalletRead=true;return {kind:'deepseek',status:'available',scope:'provider',balances:[{currency:'CNY',total:3}]}}
          if(payload.op==='publicPricing') throw Error('mock feed failed for offline fixture')
          if(payload.op==='location') return {status:'denied'}
          if(payload.op==='request'){
            const id=payload.id
            const say=(type,extra={})=>window.seekDeckReceive({type,id,...extra})
            const usage={ input_tokens:113, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:344 }
            const count=++window.mockResponses
            const frames=[
              {type:'message_start',message:{id:'qa',model:standard.model,usage:{...usage,input_tokens:888,output_tokens:0}}},
              {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
              {type:'content_block_delta',index:0,delta:{type:'text_delta',text:'示例账单 '+count}},
              {type:'content_block_stop',index:0},
              {type:'message_delta',delta:{stop_reason:'end_turn'}, ...(count===1 && {usage})},
              {type:'message_stop'},
            ].map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')
            const data=btoa(String.fromCharCode(...new TextEncoder().encode(frames)))
            setTimeout(()=>{say('response',{status:200,contentType:'text/event-stream'});say('data',{data});say('end')},25)
          }
          return true
        }}}}
      },Boolean(viewport.router))
      await page.goto(url)
      if(!viewport.router) await page.waitForFunction(()=>window.mockWalletRead===true)
      const composer=page.locator('textarea:visible').first()
      for(let count=1;count<=(viewport.router?1:2);count++){
        await composer.fill('测试账单 '+count)
        await composer.press('Enter')
        await page.getByText('示例账单 '+count,{exact:true}).waitFor()
        await page.getByRole('button',{name:'本轮 API 用量与费用',exact:true}).nth(count-1).click()
        const dlg=page.getByRole('dialog',{name:'本轮 API 用量与费用'})
        if(viewport.router){
          await dlg.getByText(/OpenRouter 渠道报价/).first().waitFor()
          await dlg.getByText('—',{exact:true}).first().waitFor()
          assert.equal(await dlg.getByText(/模型费用小计/).count(),1)
          if(out) await page.screenshot({path:path.join(out,'Pricing-OpenRouter-reference-mock.png')})
        }else await dlg.getByText(count===1?'¥0.0015':'服务端未返回最终 Token 用量，未知不代表免费。',{exact:true}).first().waitFor()
        if(count===1&&!viewport.router){
          await dlg.getByText('113 tokens',{exact:true}).first().waitFor()
          await dlg.getByText('另一币种的官方价格（不计入小计）',{exact:true}).first().waitFor()
          assert.equal(await dlg.getByText('888 tokens',{exact:true}).count(),0)
          await dlg.getByText('344 tokens',{exact:true}).first().waitFor()
          await dlg.getByText('¥0.0001',{exact:true}).waitFor()
          await dlg.getByText('¥0.0014',{exact:true}).waitFor()
          assert.equal(await dlg.getByText('¥0.001489',{exact:true}).count(),0)
          if(out&&viewport.width===390) await page.screenshot({path:path.join(out,'Pricing-DeepSeek-official-mock.png')})
        }else{
          assert.equal(await dlg.getByText('¥0',{exact:true}).count(),0)
        }
        await dlg.getByRole('button',{name:'关闭'}).click()
      }
      assert.deepEqual(errors,[])
      console.log('PASS billing UI width='+viewport.width+': final official usage, CNY cost, missing usage without zero charge')
      await page.close()
    }
  }finally{if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
