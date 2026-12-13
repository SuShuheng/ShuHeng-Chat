const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath, onlyModel, out] = process.argv.slice(2)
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
const overrides = [
  {mode:'official',model:'deepseek-flash',format:'messages',override:'magpie',phone:true},
  {mode:'custom',model:'openai/magpie-fixture',format:'completions',magpie:true,override:'deepseek'},
  {mode:'custom',model:'third-party',format:'responses',override:'magpie'},
  {mode:'custom',model:'third-party',format:'responses',override:'deepseek',missing:true},
]
const modes = [
  {mode:'custom',model:'fixture',format:'completions'},
  {mode:'custom',model:'openai/magpie-fixture',format:'completions',magpie:true},
  {mode:'custom',model:'third-party',format:'responses'},
  {mode:'custom',model:'vendor-model',format:'messages'},
  {mode:'official',model:'deepseek-v4-pro',format:'messages'},
  {mode:'official',model:'deepseek-flash',format:'messages'},
]
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
    const fixtures = onlyModel==='overrides' ? overrides : onlyModel ? modes.filter(f => f.model === onlyModel) : modes
    assert(fixtures.length > 0, 'unknown search fixture')
    for (const fixture of fixtures) {
      const custom = fixture.mode === 'custom'
      const split = true
      const page = await browser.newPage({viewport:fixture.override&&!fixture.phone?{width:1024,height:768}:{width:440,height:880},
        locale:'zh-CN',isMobile:true,hasTouch:true,permissions:['microphone'],
        ...(fixture.override&&{userAgent:fixture.phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X)'})})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
      await installTurnTitleFixture(page)
      await page.addInitScript(({mode,model,format,magpie,override,missing}) => {
        window.routeCalls = []
        window.searchFixture = 'good'
        localStorage.setItem('chat-demo:locale','zh-CN')
        for(const key of ['chat-demo:search','chat-demo:custom-deepseek-search']){
          if(localStorage.getItem(key)===null)localStorage.setItem(key,'false')
        }
        const binding={connectionId:magpie?'magpie-fixture':mode==='official'?'deepseek':'other-fixture',modelId:model}
        if (magpie||override) localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({
          defaultRef:binding,favorites:[binding],directory:{},manual:{},efforts:{},
        }))
        const status = {ready:true,officialKeyReady:override?!missing:!magpie,mode,format,model,epoch:'test',registry:Boolean(magpie||override)}
        const encode = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
        const cite = {type:'web_search_result',title:'实际引用标题',url:'https://example.com/source',snippet:'检索摘要 123',
          encrypted_content:'PRIVATE_ENCRYPTED_RESULT',site_icon:null,site_name:'Example',page_age:null}
        const reply = (msg,type,json,httpStatus=200) => {
          const id=msg.id
          setTimeout(()=>{
            window.seekDeckReceive({type:'response',id,status:httpStatus,contentType:type})
            window.seekDeckReceive({type:'data',id,data:encode(json)})
            window.seekDeckReceive({type:'end',id})
          },20)
        }
        const sse = events => events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join('')
        let turn = 0
        window.webkit = {messageHandlers:{seekDeck:{postMessage: async m => {
          if (m.op==='status') return status
          if (m.op==='modelConnections' && (magpie||override)) return {legacy:binding,connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:status.officialKeyReady},
            {id:'magpie-fixture',kind:'magpie',label:'Magpie',base:'https://gateway.example/v1',format:'completions',hasKey:true},
            ...(override?[
              {id:'other-fixture',kind:'custom',label:'Other',base:'https://other.example/v1',format,hasKey:true},
              {id:'second-gateway',kind:'magpie',label:'Magpie QA 2',base:'https://gateway2.example/v1',format:'responses',hasKey:true},
            ]:[]),
          ]}
          if (m.op==='location') return {status:'denied'}
          if (m.op !== 'request') return true
          const text = new TextDecoder().decode(Uint8Array.from(atob(m.body),x=>x.charCodeAt(0)))
          const json = m.route === '/v1/tools/asr' ? null : JSON.parse(text)
          window.routeCalls.push({route:m.route,purpose:m.purpose,epoch:m.epoch,json,format:m.format,
            credentials:Object.keys(m).filter(k=>/auth|key|secret/i.test(k)),contentType:m.contentType,target:m.target})
          if (m.purpose === 'magpieSearch') {
            reply(m,'text/event-stream',sse([{jsonrpc:'2.0',id:1,result:{
              isError:window.searchFixture!=='good',
              content:[{type:'text',text:'1. 实际引用标题 — https://example.com/source\n检索摘要 123\n2. Bad — javascript:alert(1)'}],
            }}]))
            return true
          }
          if (m.purpose === 'deepSeekSearch') {
            const docs = window.searchFixture === 'good' ? [cite,{...cite,url:'javascript:alert(1)'},cite] : []
            reply(m,'application/json',JSON.stringify({type:'message',model:'deepseek-flash',stop_reason:'end_turn',
              usage:{input_tokens:128,cache_creation_input_tokens:0,cache_read_input_tokens:0,output_tokens:17},
              content:[{type:'server_tool_use',id:'s',name:'deepseek_web_search',input:{action:'search',queries:['查询样本']}},
              {type:'web_search_tool_result',tool_use_id:'s',kind:'search',content:docs},{type:'text',text:'SEARCH_MODEL_TEXT_NOT_FORWARDED'}]}))
            return true
          }
          if (m.route==='/v1/tools/tts') { reply(m,'application/octet-stream',' '.repeat(4800)); return true }
          if (m.route==='/v1/tools/asr') { reply(m,'application/json',JSON.stringify({text:'语音识别模拟成功'})); return true }
          const hasSearch=(json.tools??[]).some(t=>(t.name??t.function?.name)==='shuheng_web_search')
          if(hasSearch&&!JSON.stringify(json).includes('Application tool results')){
            const q='模型提炼的公开检索词'
            const id='fixture_function'
            const name='shuheng_web_search'
            const args=JSON.stringify({query:q})
            if(format==='completions')reply(m,'text/event-stream',sse([{model,choices:[{delta:{tool_calls:[
              {index:0,id,function:{name,arguments:args}}]},finish_reason:'tool_calls'}]}]))
            else if(format==='responses')reply(m,'text/event-stream',sse([{type:'response.output_item.added',output_index:0,
              item:{type:'function_call',call_id:id,name,arguments:args}},{type:'response.completed',response:{model,status:'completed'}}]))
            else reply(m,'text/event-stream',sse([{type:'message_start',message:{id,model}},
              {type:'content_block_start',index:0,content_block:{type:'tool_use',id,name,input:{query:q}}},
              {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}]))
            return true
          }
          turn++
          const output = JSON.stringify(json).includes('live sources could not be verified') ? '本次搜索未能核实网页来源。' : '正常模型回答 ' + turn
          if (format==='completions') reply(m,'text/event-stream',sse([{model,choices:[{delta:{content:output},finish_reason:'stop'}]}]))
          else if (format==='responses') reply(m,'text/event-stream',sse([{type:'response.output_text.delta',delta:output},{type:'response.completed',response:{model}}]))
          else reply(m,'text/event-stream',sse([
            {type:'message_start',message:{id:'mock',model}},
            {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
            {type:'content_block_delta',index:0,delta:{type:'text_delta',text:output}},
            {type:'content_block_stop',index:0},
            {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null}},
            {type:'message_stop'},
          ]))
          return true
        }}}}
      },fixture)
      await page.goto(url)
      const input = page.locator('textarea:visible').first()
      const search = async (toggle=true) => {
        await page.locator('[data-glass-tab=settings]').click()
        await page.locator('[data-section=tools]').click()
        const group=page.getByTestId('search-enabled-group')
        await group.locator('summary').click()
        const control=group.getByRole('switch').nth(fixture.mode==='official'?0:1)
        if(toggle)await control.click()
        const checked=await control.isChecked()
        await page.locator('[data-glass-tab=chat]').click()
        return checked
      }
      if(fixture.override) {
        if(fixture.missing) await page.evaluate(()=>localStorage.setItem('chat-demo:custom-deepseek-search','true'))
        await page.getByRole('button',{name:'设置',exact:true}).click()
        const panel=page.getByTestId('web-search-settings')
        assert.equal(await panel.count(),0)
        await page.locator('[data-section=tools]').click()
        await page.getByTestId('search-routing-group').locator('summary').click()
        await panel.getByRole('radio',{name:'跟随对话模型'}).waitFor()
        assert(await panel.getByRole('radio',{name:'跟随对话模型'}).isChecked())
        const label=fixture.override==='magpie'?'Magpie 专属搜索':'DeepSeek-API 搜索'
        await panel.getByRole('radio',{name:label}).check()
        if(fixture.override==='magpie') await panel.getByLabel('Magpie 搜索网关').selectOption('second-gateway')
        if(fixture.missing) await panel.getByText('请在「模型」中配置官方 DeepSeek API Key。').waitFor()
        await page.reload()
        await page.getByRole('button',{name:'设置',exact:true}).click()
        await page.locator('[data-section=tools]').click()
        await page.getByTestId('search-routing-group').locator('summary').click()
        assert(await panel.getByRole('radio',{name:label}).isChecked())
        if(fixture.override==='magpie') assert.equal(await panel.getByLabel('Magpie 搜索网关').inputValue(),'second-gateway')
        if(out && !fixture.missing && (fixture.phone || fixture.mode==='custom' && fixture.override==='deepseek'))
          await page.screenshot({path:path.join(out,(fixture.phone?'iPhone':'iPad')+'-Model-Driven-Search.png')})
        await page.keyboard.press('Escape')
        await page.locator('[data-glass-tab=chat]').click()
        assert.equal(await search(!fixture.missing),true)
        await input.fill('单独发送给搜索的问题')
        await input.press('Enter')
        await page.getByText(fixture.missing?'本次搜索未能核实网页来源。':'正常模型回答 1',{exact:true}).waitFor()
        const sent=await page.evaluate(()=>window.routeCalls)
        const chat=sent.at(-1)
        assert.equal(chat.json.model,fixture.model)
        assert(!chat.json.tools?.some(t=>t.name==='deepseek_web_search' || t.function?.name==='deepseek_web_search'))
        assert.equal(sent.length,fixture.missing?1:3)
        assert.equal(sent[0].purpose,'default')
        assert(!JSON.stringify(sent[0].json).includes('Web search references'), 'first model call has no prefetched sources')
        if(!fixture.missing){
          const provider=sent[1]
          assert.equal(provider.purpose,fixture.override==='magpie'?'magpieSearch':'deepSeekSearch')
          assert.deepEqual(provider.json,{question:'模型提炼的公开检索词'})
          assert(JSON.stringify(chat.json).includes('https://example.com/source'))
          if(fixture.override==='magpie'){
            assert.deepEqual(provider.target,{connectionId:'second-gateway'})
            assert.equal(provider.format,'responses')
          }
        }else assert(JSON.stringify(chat.json).includes('requires a configured official DeepSeek API key'))
        assert(sent.every(r=>r.credentials.length===0))
        assert.deepEqual(errors,[])
        console.log('PASS explicit '+fixture.override+' / '+fixture.model+' / missing='+Boolean(fixture.missing))
        await page.close()
        continue
      }
      await input.fill('仅有第一轮的私密内容')
      await input.press('Enter')
      await page.getByText('正常模型回答 1',{exact:true}).waitFor()
      assert.equal(await search(),true)
      const disclosure = page.getByRole('status').filter({hasText:/通过选中的 Magpie 网关联网搜索/})
      if (fixture.magpie) await disclosure.waitFor()

      await input.fill('仅发送给搜索的这一轮问题')
      await input.press('Enter')
      await page.getByText('正常模型回答 2',{exact:true}).waitFor()
      const calls=await page.evaluate(()=>window.routeCalls)
      assert.equal(calls.length,4)
      assert.equal(calls[0].json.tools?.some(x=>x.name==='deepseek_web_search') ?? false,false)
      const final = calls.at(-1).json
      if (split) {
        assert.equal(calls[1].purpose,'default')
        assert.equal(calls[2].purpose,fixture.magpie?'magpieSearch':'deepSeekSearch')
        assert.deepEqual(calls[2].json,{question:'模型提炼的公开检索词'})
        const finalText=JSON.stringify(final)
        assert(finalText.includes('检索摘要 123'))
        assert(finalText.includes('https://example.com/source'))
        assert(!finalText.includes('PRIVATE_ENCRYPTED_RESULT'))
        assert(!finalText.includes('SEARCH_MODEL_TEXT_NOT_FORWARDED'))
        assert(!finalText.includes('javascript:alert'))
        assert(!finalText.includes('deepseek_web_search'))
        const cost=page.getByRole('button',{name:'本轮 API 用量与费用',exact:true}).last()
        await cost.click()
        const bill=page.getByRole('dialog',{name:'本轮 API 用量与费用'})
        await bill.getByText(fixture.magpie?'智能搜索 · Magpie':'智能搜索 · DeepSeek Flash',{exact:true}).waitFor()
        assert.equal(await bill.getByText(/145/).count()>0,!fixture.magpie)
        if (fixture.magpie) {
          await bill.getByText(/Magpie 搜索未提供用量或费用/).waitFor()
          assert.equal(calls.some(c=>c.purpose==='deepSeekSearch'),false)
        }
        await bill.getByRole('button',{name:'关闭'}).click()
        if (fixture.magpie) {
          await page.evaluate(()=>{window.searchFixture='empty'})
          await input.fill('Magpie 搜索失败样例')
          await input.press('Enter')
          await page.getByText('本次搜索未能核实网页来源。',{exact:true}).waitFor()
          const end=await page.evaluate(()=>window.routeCalls)
          assert.equal(end.length,7)
          assert.equal(end.at(-2).purpose,'magpieSearch')
          assert(JSON.stringify(end.at(-1).json).includes('web search failed'))
          assert.equal(end.some(c=>c.purpose==='deepSeekSearch'),false)
          // Toast appears the first time the selected route searches, not on later
          // toggles or a new WebView. Search errors themselves remain repeatable.
          await disclosure.waitFor({state:'hidden'})
          await search()
          await search()
          await page.waitForTimeout(150)
          assert.equal(await disclosure.count(),0)
          await page.reload()
          assert.equal(await search(false),true)
          assert.equal(await disclosure.count(),0)
          await search()
          await search()
          await page.waitForTimeout(150)
          assert.equal(await disclosure.count(),0)

        }
        if (fixture.model==='fixture') {
          await page.evaluate(()=>{window.searchFixture='empty'})
          await input.fill('无来源搜索')
          await input.press('Enter')
          await page.getByText('本次搜索未能核实网页来源。',{exact:true}).waitFor()
          const end=await page.evaluate(()=>window.routeCalls)
          assert.equal(end.length,7)
          assert.equal(end.at(-2).purpose,'deepSeekSearch')
          assert(JSON.stringify(end.at(-1).json).includes('web search returned no results'))
          await search()
          await input.fill('普通对话继续')
          await input.press('Enter')
          await page.getByText('正常模型回答 4',{exact:true}).waitFor()
          const read = page.getByRole('button',{name:'朗读正文',exact:true}).last()
          await read.click()
          await page.waitForFunction(()=>window.routeCalls.some(c=>c.route==='/v1/tools/tts'))
          const callsWithTts=await page.evaluate(()=>window.routeCalls)
          assert.equal(callsWithTts.at(-1).json.text,'正常模型回答 4')
          await page.getByRole('button',{name:'语音输入',exact:true}).click()
          const stopRecording = page.getByRole('button',{name:'结束录音并转写',exact:true})
          await stopRecording.waitFor()
          await page.waitForTimeout(1100)
          await stopRecording.click()
          await page.waitForFunction(()=>window.routeCalls.some(c=>c.route==='/v1/tools/asr'))
          await page.waitForFunction(()=>document.querySelector('textarea')?.value.includes('语音识别模拟成功'))
          assert.equal((await page.evaluate(()=>window.routeCalls.at(-1))).route,'/v1/tools/asr')
        }
      } else {
        assert.equal(final.tools.some(x=>x.name==='deepseek_web_search'),true)
      }
      assert(calls.every(c=>c.credentials.length===0))
      assert.deepEqual(errors,[])
      console.log('PASS '+fixture.model+'/'+fixture.format+': correct search route, references and separate search billing')
      await page.close()
    }
  } finally { if(browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
