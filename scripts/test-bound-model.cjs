const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [root, executablePath] = process.argv.slice(2)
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
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath, headless:true,args:['--disable-background-networking','--no-first-run']})
    const page = await browser.newPage({viewport:{width:1024,height:768},locale:'zh-CN'})
    const errors=[]
    page.on('pageerror',error=>errors.push(String(error)))
    await page.route('**/*', r => r.request().url().startsWith(origin+'/') ? r.continue() : r.abort())
    await installTurnTitleFixture(page, '原会话')
    await page.addInitScript(()=>{
      const official={connectionId:'deepseek',modelId:'deepseek-flash'}
      const magpie={connectionId:'magpie',modelId:'openai/fixture'}
      const ekey=JSON.stringify(['deepseek','deepseek-flash'])
      const key='chat-demo:model-catalog-v1'
      if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({
        defaultRef:official,favorites:[official,magpie],directory:{magpie:[{id:'openai/fixture',label:'Fixture',efforts:['low','xhigh']}]},
        manual:{},efforts:{[ekey]:{ordinary:'off',deep:'high'},[JSON.stringify(['magpie','openai/fixture'])]:{ordinary:'low',deep:'xhigh'}}}))
      window.wire=[]
      window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
        if (req.op==='status') return {ready:true,registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages',epoch:'test'}
        if (req.op==='modelConnections') return {connections:[
          {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
          {id:'magpie',kind:'magpie',label:'Magpie',base:'https://gateway.example',format:'completions',hasKey:true},
        ],legacy:official}
        if (req.op==='publicPricing') throw new Error('Local pricing fixture: no live calls')
        if (req.op!=='request') return {status:'denied'}
        const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),s=>s.charCodeAt(0))))
        const {format,target,id} = req
        window.wire.push({format,target,body,keys:Object.keys(req).filter(key=>/auth|secret|key/.test(key))})
        const model=target.modelId, answer='测试回答 '+window.wire.length
        const usage = {input_tokens:100,cache_read_input_tokens:20,cache_creation_input_tokens:0,output_tokens:30}
        const sse = format==='messages' ? [
          {type:'message_start',message:{id,model}},
          {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
          {type:'content_block_delta',index:0,delta:{type:'text_delta',text:answer}},
          {type:'content_block_stop',index:0},
          {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null,title:'原会话'},usage},
          {type:'message_stop'},
        ] : [
          {id,model,choices:[{delta:{content:answer},finish_reason:'stop'}]},
          {choices:[],usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:20},completion_tokens:30,
            completion_tokens_details:{reasoning_tokens:8}}},
        ]
        const data=sse.map(p=>'data: '+JSON.stringify(p)+'\n\n').join('')
        const bytes=btoa(String.fromCharCode(...new TextEncoder().encode(data)))
        setTimeout(()=>{
          window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
          window.seekDeckReceive({type:'data',id,data:bytes})
          window.seekDeckReceive({type:'end',id})
        },30)
        return true
      }}}}
    })
    const send = async (message, n) => {
      const input=page.locator('textarea:visible').first()
      await input.fill(message)
      await input.press('Enter')
      await page.locator('main').getByText('测试回答 '+n,{exact:true}).waitFor()
    }
    await page.goto(origin)
    await page.getByText(/今天有什么/).waitFor()
    await page.waitForTimeout(500)
    const chooseEffort=async name=>{
      await page.locator('[data-model-effort]').click()
      await page.locator('[data-choice-row][aria-pressed=true]').click()
      await page.locator('.glass-efforts').getByRole('button',{name,exact:true}).click()
    }
    await chooseEffort('high')
    await send('第一轮固定官方模型',1)
    let wire=await page.evaluate(()=>window.wire)
    assert.deepEqual(wire[0].target,{connectionId:'deepseek',modelId:'deepseek-flash'})
    assert.deepEqual(wire[0].body.output_config,{effort:'high'})
    assert.equal(wire[0].body.thinking.type,'enabled')
    await page.evaluate(()=>{
      const k='chat-demo:model-catalog-v1', s=JSON.parse(localStorage.getItem(k))
      s.defaultRef={connectionId:'magpie',modelId:'openai/fixture'}
      s.efforts[JSON.stringify(['deepseek','deepseek-flash'])].ordinary='max'
      localStorage.setItem(k,JSON.stringify(s))
    })
    await page.reload()
    await page.waitForTimeout(350)
    await page.locator('[data-glass-tab=history]').click()
    await page.getByText('原会话',{exact:true}).first().click()
    await page.getByText('测试回答 1',{exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'重新生成',exact:true}).count(),0,'non-off cannot regenerate')
    await page.locator('textarea:visible').first().fill('继续使用当前会话已绑定的模型')
    await page.locator('textarea:visible').first().press('Enter')
    await page.waitForFunction(()=>window.wire.length===1)
    wire=await page.evaluate(()=>window.wire)
    assert.equal(wire[0].target.connectionId,'deepseek')
    assert.equal(wire[0].body.output_config.effort,'max')
    await page.locator('[data-glass-tab=history]').click()
    await page.getByRole('button',{name:'开启新对话',exact:true}).first().click()
    await chooseEffort('xhigh')
    await send('新会话使用 Magpie',2)
    wire=await page.evaluate(()=>window.wire)
    assert.deepEqual(wire[1].target,{connectionId:'magpie',modelId:'openai/fixture'})
    assert.equal(wire[1].body.reasoning_effort,'xhigh')
    assert.equal(wire[1].body.stream_options.include_usage,true)
    await page.locator('#open-conversation-tree').press('Enter')
    await page.waitForFunction(()=>document.querySelectorAll('#conversation-details [data-branch-node]').length===1)
    await page.locator('[data-glass-tab=chat]').click()
    await send('发送新的问答轮次',3)
    await page.locator('[data-glass-tab=tree]').click()
    await page.waitForFunction(()=>document.querySelectorAll('#conversation-details [data-branch-node]').length===2)
    assert.equal(await page.locator('#right-content-tree button').count(),0)
    assert(wire.every(x=>x.keys.length===0))
    assert.deepEqual(errors,[])
    console.log('PASS persisted model pin, old effort updated on the next turn, new default only for new chat, explicit target and stream usage, no credentials in WebView')
  } finally { if (browser) await browser.close(); server.close() }
})().catch(error=>{ console.error(error); process.exitCode=1 })
