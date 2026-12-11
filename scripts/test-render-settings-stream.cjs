const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath] = process.argv.slice(2)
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
  const out=process.argv[4]
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']})
  try{
    for(const test of [
      {id:'iPhone',w:390,h:844,ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'},
      {id:'iPad',w:834,h:1194,ua:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15'}
    ]){
      const page=await browser.newPage({viewport:{width:test.w,height:test.h},locale:'zh-CN',isMobile:true,hasTouch:true,userAgent:test.ua})
      page.setDefaultTimeout(10000)
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(()=>{
        Object.defineProperty(navigator,'maxTouchPoints',{value:5})
        const target={connectionId:'magpie',modelId:'fixture/reasoner'}
        localStorage.setItem('chat-demo:locale','zh-CN')
        localStorage.setItem('chat-demo:thinking','true')
        localStorage.setItem('chat-demo:code-render-mode','manual')
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({
          defaultRef:target,favorites:[target],directory:{magpie:[{id:target.modelId,label:'Magpie 测试模型',efforts:['high']}]},manual:{},efforts:{}
        }))
        window.state={cancel:[],features:[],title:[],chat:[]}
        let stage=1
        const emit=(id,...frames)=>({type:'data',id,data:btoa(String.fromCharCode(...new TextEncoder().encode(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join(''))))})
        const start=(id)=>({type:'message_start',message:{id,model:target.modelId}})
        const stop=[{type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}]
        const header=(id)=>({type:'response',id,status:200,contentType:'text/event-stream'})
        let hidden=false, transientFailures=0
        Object.defineProperty(document,'visibilityState',{get:()=>hidden?'hidden':'visible'})
        window.simulateVisibility=state=>{hidden=state==='hidden';if(!hidden)transientFailures=2}
        window.go=n=>stage=n
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return{ready:true,registry:true,officialKeyReady:false,mode:'custom',format:'messages',model:target.modelId,epoch:'magpie-demo',durableChat:true}
          if(req.op==='modelConnections')return{legacy:target,connections:[{id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:false},{id:'magpie',kind:'magpie',label:'Magpie',base:'https://fixture.invalid/v1',format:'messages',hasKey:true}]}
          if(req.op==='location')return{status:'denied'}
          if(req.op==='publicPricing')throw Error('offline')
          if(req.op==='diagnosticFeature'){window.state.features.push(req.feature);return true}
          if(req.op==='cancel'){window.state.cancel.push(req.id);return true}
          if(req.op==='request'&&req.purpose==='turnTitle'){
            window.state.title.push(req.id)
            setTimeout(()=>{
              window.seekDeckReceive(header(req.id))
              window.seekDeckReceive(emit(req.id,start(req.id),
                {type:'content_block_start',index:0,content_block:{type:'text',text:'周末阅读安排'}},...stop))
            },30)
            // Terminal frame deliberately precedes socket EOF. No reader cancellation is necessary.
            setTimeout(()=>window.seekDeckReceive({id:req.id,type:'end'}),1200)
            return true
          }
          if(req.op==='request'&&req.durableChat){
            if(window.state.chat.includes(req.id))throw Error('Duplicate POST')
            window.state.chat.push(req.id)
            return true
          }
          if(req.op==='chatContinuityPoll'){
            if(hidden){window.state.hiddenPolls=(window.state.hiddenPolls??0)+1;throw Error('bridge suspended')}
            if(transientFailures>0){transientFailures--;throw Error('bridge reattaching')}
            const id=req.id
            if(!window.state.chat.includes(id))return{state:'missing',cursor:0,events:[]}
            const events=[header(id),emit(id,start(id),
              {type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}},
              {type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'先保留两段不被打扰的时间。\n\n上午阅读，下午复盘。'}})]
            if(stage>=2)events.push(emit(id,{type:'content_block_delta',index:0,
              delta:{type:'thinking_delta',thinking:'\n\n每段只设一个目标，结束后留几分钟记笔记。'}}))
            if(stage>=3)events.push(emit(id,{type:'content_block_stop',index:0},
              {type:'content_block_start',index:1,content_block:{type:'text',text:'建议上午阅读，下午整理笔记，各预留 30 分钟。'}},
              {type:'content_block_stop',index:1},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}),{id,type:'end'})
            return{events:events.slice(req.cursor),cursor:events.length,state:stage>=3?'done':'pending'}
          }
          return true
        }}}}
      })
      await page.goto(origin)
      await page.waitForFunction(()=>window.seekDeckUIReady===true)
      await page.waitForTimeout(350)
      const editor=page.getByRole('textbox').filter({visible:true}).first()
      await editor.fill('帮我安排周末的阅读时间。')
      await editor.press('Enter')
      await page.getByText('上午阅读，下午复盘。',{exact:true}).waitFor().catch(async e=>{console.log(await page.locator('body').innerText(),await page.evaluate(()=>window.state),errors);throw e})
      if(test.id==='iPhone')await page.getByRole('button',{name:'打开边栏',exact:true}).click()
      await page.getByRole('button',{name:'设置',exact:true}).click()
      await page.getByRole(test.id==='iPhone'?'button':'tab',{name:'对话',exact:true}).click()
      const advanced=page.getByTestId('conversation-advanced')
      await advanced.getByText('高级',{exact:true}).click()
      await advanced.getByRole('combobox',{name:'代码预览',exact:true}).selectOption('auto')
      await advanced.getByRole('switch',{name:'HTML 渲染完成后自动打开右栏'}).check()
      await page.keyboard.press('Escape')
      if(test.id==='iPhone') {
        const close=page.getByRole('button',{name:'收起边栏',exact:true})
        if(await close.isVisible())await close.click()
      }
      await page.evaluate(()=>window.simulateVisibility('hidden'))
      await page.waitForTimeout(1900)
      assert.equal(await page.evaluate(()=>window.state.hiddenPolls??0),0,'renderer does not poll native bridge during suspension')
      await page.evaluate(()=>{window.simulateVisibility('visible');window.go(2)})
      await page.getByText('每段只设一个目标，结束后留几分钟记笔记。',{exact:true}).waitFor()
      await page.getByRole('button',{name:/正在思考/}).waitFor()
      if(out)await page.screenshot({path:path.join(out,test.id+'-Rendering-Settings-Continues.png')})
      await page.evaluate(()=>window.go(3))
      await page.getByText('建议上午阅读，下午整理笔记，各预留 30 分钟。',{exact:true}).waitFor()
      const state=await page.evaluate(()=>window.state)
      assert.deepEqual([state.chat.length,state.title.length,state.cancel.length],[1,1,0])
      assert.equal(state.features.filter(x=>x==='codeRenderSettings').length,2)
      assert.deepEqual(errors,[])
      console.log('PASS',test.id,': change render options and simulate suspension/return during same stream, no duplicate/aborted POST, distinct title without cancelling on terminal SSE')
      await page.close()
    }
  }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
