const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [root, executablePath, out] = process.argv.slice(2)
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
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    for(const format of ['messages','completions','responses']){
      const phone=format==='completions'
      const tablet=format==='responses'
      const page=await browser.newPage({viewport:phone?{width:390,height:844}:tablet?{width:1024,height:768}:{width:1180,height:820},locale:'zh-CN',
        ...(phone && {isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'}),
        ...(tablet && {hasTouch:true,userAgent:'Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'})})
      page.setDefaultTimeout(9000)
      console.log('CHECK '+format)
      const errors=[]
      page.on('pageerror',e=>errors.push(String(e)))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(format=>{
        const custom=format!=='messages'
        const target=custom ? {connectionId:'fixture',modelId:'sample/model'} : {connectionId:'deepseek',modelId:'deepseek-flash'}
        const titleTarget={connectionId:'magpie',modelId:'example/quick-title',label:'Quick Title'}
        const key='chat-demo:model-catalog-v1'
        if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({defaultRef:target,favorites:[target,titleTarget],directory:{fixture:[{id:'sample/model',label:'Fixture',efforts:['high','minimal','low']}],magpie:[{id:titleTarget.modelId,label:titleTarget.label,efforts:['off','high'],canDisableThinking:true,offWireEffort:'off'}]},manual:{},efforts:{}}))
        const enc=frames=>btoa(String.fromCharCode(...new TextEncoder().encode(frames.map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''))))
        const emit=(req,value,status=200)=>{
          const {id}=req, model=req.target?.modelId??target.modelId
          const title=req.purpose==='turnTitle'
          const input=title?7:100, output=title?3:50
          const sa={input_tokens:input,output_tokens:output,cache_read_input_tokens:0,cache_creation_input_tokens:0}
          const usageOAI={prompt_tokens:input,completion_tokens:output,prompt_tokens_details:{cached_tokens:0}}
          const usageResponses={input_tokens:input,output_tokens:output,input_tokens_details:{cached_tokens:0}}
          const frames=req.format==='messages'?[
            {type:'message_start',message:{id,model,usage:{...sa,output_tokens:0}}},
            {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
            {type:'content_block_delta',index:0,delta:{type:'text_delta',text:value}},
            {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn',title:'不能使用这个标题'},usage:sa},{type:'message_stop'},
          ]:req.format==='responses'?[
            {type:'response.created',response:{id,model}},{type:'response.output_text.delta',delta:value},{type:'response.completed',response:{id,model,status:'completed',usage:usageResponses}},
          ]:[{id,model,choices:[{delta:{content:value},finish_reason:'stop'}],usage:usageOAI}]
          window.seekDeckReceive({type:'response',id,status,contentType:status===200?'text/event-stream':'application/json'})
          if(status===200)window.seekDeckReceive({type:'data',id,data:enc(frames)})
          window.seekDeckReceive({type:'end',id})
        }
        window.titleWire=[]; window.replyWire=[]; window.releaseReply=n=>emit(window.replyWire[n-1].req,'正常回复 '+n); window.finishTitle=(index,value,status)=>emit(window.titleWire[index].req,value,status)
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return{ready:true,registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages',epoch:'mock'}
          if(req.op==='modelConnections')return{connections:[{id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
            {id:'fixture',kind:'custom',label:'Fixture',base:'https://fixture.example',format,hasKey:true},
            {id:'magpie',kind:'magpie',label:'Magpie',base:'https://magpie.example/v1',format:'responses',hasKey:true}],legacy:target}
          if(req.op==='request'){
            const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
            const system=body.system??body.instructions??body.messages?.[0]?.content
            if(typeof system==='string'&&system.startsWith('Produce a concise chat title')){
              if(req.format==='completions' && ('max_tokens' in body || 'stream_options' in body)) {
                setTimeout(()=>emit(req,'',400),20);return true
              }
              window.titleWire.push({req,body})
            }else{
              const n=window.replyWire.push({req,body})
              if(!window.holdBody) setTimeout(()=>emit(req,'正常回复 '+n),35)
            }
            return true
          }
          return {status:'denied'}
        }}}}
      },format)
      const send=async(text,n)=>{
        const input=page.locator('textarea:visible').first()
        await page.evaluate(()=>{window.holdBody=true})
        await input.fill(text)
        await input.press('Enter')
        // A title request must start with the main response deliberately withheld.
        await page.waitForFunction(n=>window.titleWire.length>=n&&window.replyWire.length>=n,n)
        await page.evaluate(n=>{window.releaseReply(n);window.holdBody=false},n)
        await page.getByText('正常回复 '+n,{exact:true}).first().waitFor()
      }
      await page.goto(origin)
      await page.getByText(/今天有什么/).waitFor()
      await page.waitForTimeout(350)
      await send('第一轮私有正文',1)
      await send('第二轮独立问题',2)
      const wire=await page.evaluate(()=>({titles:window.titleWire,replies:window.replyWire}))
      for(let i=0;i<2;i++){
        const {body,req}=wire.titles[i]
        assert.deepEqual(req.target,wire.replies[i].req.target,'auxiliary call must use the exact reply target')
        assert.equal(req.format, format)
        assert.equal(req.purpose,'turnTitle')
        if(format==='messages'){assert.equal(body.max_tokens,64);assert.equal(body.thinking.type,'disabled')}
        if(format==='completions'){assert.equal(body.max_tokens,undefined);assert.equal(body.reasoning_effort,'minimal')}
        if(format==='responses'){assert.equal(body.max_output_tokens,256);assert.equal(body.reasoning.effort,'minimal')}
        assert(!body.tools?.length)
        const turns=(body.input??body.messages).filter(t=>t.role!=='system')
        assert.equal(turns.length,1,'title call excludes previous turns')
        assert.deepEqual(JSON.parse(turns[0].content),{latest:i?'第二轮独立问题':'第一轮私有正文',locale:'zh-CN'})
      }
      const current='二轮👩‍💻甲乙丙丁戊己庚'
      await page.evaluate(()=>window.finishTitle(1,'标题：二轮👩‍💻甲乙丙丁戊己庚辛壬'))
      if(phone) await page.getByRole('button',{name:'打开边栏',exact:true}).click()
      const row=page.locator('[data-session-id]').first()
      await row.getByRole('button',{name:current,exact:true}).waitFor()
      await page.evaluate(()=>window.finishTitle(0,'第一轮固定标签'))
      if(phone) await row.getByRole('button',{name:current,exact:true}).click()
      for (const button of await page.getByRole('button',{name:'本轮 API 用量与费用',exact:true}).all()) {
        await button.click()
        const dialog=page.getByRole('dialog',{name:'本轮 API 用量与费用'})
        await dialog.getByRole('heading',{name:/标题生成/}).waitFor()
        assert.equal(await dialog.getByRole('heading',{name:/标题生成/}).count(),1)
        await dialog.getByRole('button',{name:'关闭'}).click()
      }
      await page.locator('#open-conversation-tree').press('Enter')
      const graph=page.locator('#conversation-details')
      await graph.getByRole('button',{name:/第一轮固定标签/}).waitFor()
      await graph.getByRole('button',{name:new RegExp(current)}).waitFor()
      if(!phone) assert.equal(await row.getByRole('button',{name:current,exact:true}).count(),1,'older title never replaces newest')
      if(format==='messages'){
        await row.getByRole('button',{name:/更多/}).click()
        await page.getByRole('menuitem',{name:'重命名'}).click()
        const rename=page.getByRole('textbox',{name:'重命名'})
        await rename.fill('我手动命名')
        await rename.press('Enter')
        await page.reload()
        await row.getByRole('button',{name:'我手动命名',exact:true}).click()
        await page.getByText('正常回复 2',{exact:true}).first().waitFor()
        const compose=page.locator('textarea:visible').first()
        await compose.fill('第三轮不改手动名')
        await compose.press('Enter')
        await page.waitForFunction(()=>window.titleWire.length===1)
        await page.evaluate(()=>window.finishTitle(0,'仍可给这轮命名'))
        if(!await graph.isVisible()) await page.locator('#open-conversation-tree').press('Enter')
        await graph.getByRole('button',{name:/仍可给这轮命名/}).waitFor()
        assert.equal(await row.getByRole('button',{name:'我手动命名',exact:true}).count(),1)
        await compose.fill('这次标题接口失败不影响正文')
        await compose.press('Enter')
        await page.waitForFunction(()=>window.titleWire.length===2)
        await page.evaluate(()=>window.finishTitle(1,'',503))
        await page.waitForFunction(()=>document.querySelectorAll('#conversation-details [data-branch-node]').length===4)
        await graph.getByRole('button',{name:/这次标题接口失败不影/}).waitFor()
        assert.equal(await row.getByRole('button',{name:'我手动命名',exact:true}).count(),1)
      }
      if (phone || tablet) {
        await page.reload()
        if (phone) await page.getByRole('button',{name:'打开边栏',exact:true}).click()
        await page.getByRole('button',{name:'设置',exact:true}).click()
        await page.getByRole(phone?'button':'tab',{name:'对话',exact:true}).click()
        await page.getByTestId('conversation-model').locator('summary').click()
        const titleModel=page.getByLabel('默认标题生成模型',{exact:true})
        assert.equal(await titleModel.inputValue(),'')
        await titleModel.selectOption({label:'Quick Title'})
        if(out){
          await titleModel.scrollIntoViewIfNeeded()
          await page.screenshot({path:path.join(out,(phone?'iPhone':'iPad')+'-Title-Model.png')})
        }
        assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('chat-demo:model-catalog-v1')).titleRef.connectionId),'magpie')
        await page.reload()
        await page.locator('textarea:visible').first().waitFor()
        await send('第三方独立标题路由',1)
        const split=await page.evaluate(()=>({title:window.titleWire[0],reply:window.replyWire[0]}))
        assert.equal(split.reply.req.target.connectionId,'fixture')
        assert.equal(split.title.req.target.connectionId,'magpie')
        assert.equal(split.title.req.target.modelId,'example/quick-title')
        assert.equal(split.title.body.reasoning.effort,'off')
        assert.equal(split.title.body.max_output_tokens,64)
        await page.evaluate(()=>window.finishTitle(0,'Magpie标题'))
        if(phone)await page.getByRole('button',{name:'打开边栏',exact:true}).click()
        await row.getByRole('button',{name:'Magpie标题',exact:true}).waitFor()
      }
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS turn titles: 3 wire formats, independent Magpie title selection, fastest supported effort, text-only title call, 10 graphemes, late-result isolation, immutable graph labels, persistent rename')
  }finally{await browser.close();server.close()}
})().catch(error=>{console.error(error);process.exit(1)})
