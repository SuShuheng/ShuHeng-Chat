const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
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
const fixtures = [
  {phone:true, android:true, mode:'custom',model:'fixture',format:'completions',connectionId:'third-party'},
  {phone:true, mode:'custom',model:'fixture',format:'completions',connectionId:'third-party'},
  {phone:false, mode:'official',model:'deepseek-flash',format:'messages',connectionId:'deepseek'},
]
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true})
    for (const fixture of fixtures) {
      const page = await browser.newPage({viewport:fixture.phone?{width:390,height:844}:{width:1024,height:768},
        isMobile:true,hasTouch:true,userAgent:fixture.android?'Mozilla/5.0 (Linux; Android 15) Mobile':fixture.phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X)'})
      const errors=[]
      page.setDefaultTimeout(8000)
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
      await installTurnTitleFixture(page)
      await page.addInitScript(({mode,model,format,connectionId,android})=>{
        window.seekDeckAndroid = android===true
        if(android)window.seekDeckAndroidSmallestWidth=390
        window.calls = []
        window.minerUOutcome = 'success'
        window.stagedDocs = {}
        let nativeToken = false
        localStorage.setItem('chat-demo:locale','zh-CN')
        const binding={connectionId,modelId:model}
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:binding,favorites:[binding],directory:{},manual:{},efforts:{}}))
        const status={ready:true,officialKeyReady:mode==='official',mode,format,model,epoch:'test',registry:true}
        let turn = 0
        window.webkit={messageHandlers:{seekDeck:{postMessage:async m=>{
          if(m.op==='status')return status
          if(m.op==='modelConnections')return {legacy:binding,connections:[
            ...(mode==='custom'?[{id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:false}]:[]),
            {id:connectionId,kind:mode,label:'Document QA',base:'https://unavailable.example/v1',format,hasKey:true},
          ]}
          if(m.op==='location')return {status:'denied'}
          if(m.op==='mineruTokenStatus')return {hasToken:nativeToken}
          if(m.op==='mineruSaveToken'){nativeToken=m.token==='test-mineru-token';return nativeToken}
          if(m.op==='stageMinerUDocument'){window.stagedDocs[m.id]={size:m.size,written:0};return true}
          if(m.op==='appendMinerUDocument'){
            const job=window.stagedDocs[m.id]
            if(!job || job.written!==m.offset || m.body.length>1_048_576)return false
            job.written+=atob(m.body).length
            return true
          }
          if(m.op==='parseMinerUDocument'){
            const job=window.stagedDocs[m.id]
            if(android && (!job || Object.hasOwn(m,'body')))return {error:'stagingFailed'}
            if(job&&job.size!==job.written)return {error:'invalidResult'}
            if(m.mode==='precise'&&!nativeToken)return {error:'tokenRequired'}
            window.calls.push({kind:'parse',ext:m.extension, keys:Object.keys(m).sort(),
              mode:m.mode,range:m.pageRange,uploaded:job?.written})
            delete window.stagedDocs[m.id]
            const outcome=window.minerUOutcome
            await new Promise(r=>setTimeout(r,420))
            return outcome==='success'?{markdown:'## Extracted document '+m.extension}:{error:outcome}
          }
          if(m.op==='prepareVisionFile' && m.kind==='image'){
            window.calls.push({kind:'pixels'})
            return {images:['QUJDRA==']}
          }
          if(m.op==='prepareVisionFile' && m.kind==='imageOCR'){
            window.calls.push({kind:'ocr'})
            await new Promise(r=>setTimeout(r,220))
            return {text:'Synthetic OCR reference'}
          }
          if(m.op==='cancelMinerUDocument'){window.calls.push({kind:'cancel'}); return true}
          if(m.op!=='request')return true
          const decoded = new TextDecoder().decode(Uint8Array.from(atob(m.body),x=>x.charCodeAt(0)))
          window.calls.push({kind:'request',route:m.route,body:JSON.parse(decoded)})
          const output='收到文档 '+(++turn)
          const events=format==='completions'?[{model,choices:[{delta:{content:output},finish_reason:'stop'}]}]:[
            {type:'message_start',message:{id:'mock',model}},
            {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
            {type:'content_block_delta',index:0,delta:{type:'text_delta',text:output}},
            {type:'content_block_stop',index:0},
            {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null}},
            {type:'message_stop'},
          ]
          setTimeout(()=>{
            const encoded=btoa(Array.from(new TextEncoder().encode(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join('')),x=>String.fromCharCode(x)).join(''))
            window.seekDeckReceive({type:'response',id:m.id,status:200,contentType:'text/event-stream'})
            window.seekDeckReceive({type:'data',id:m.id,data:encoded})
            window.seekDeckReceive({type:'end',id:m.id})
          },20)
          return true
        }}}}
      },fixture)
      const settings = async () => {
        if(fixture.phone) await page.getByRole('button',{name:'打开边栏'}).click()
        await page.getByRole('button',{name:'设置',exact:true}).click()
        await page.getByRole(fixture.phone?'button':'tab',{name:'文档解析',exact:true}).click()
        await page.getByTestId('document-parsing-group').locator(':scope > summary').click()
        return page.getByTestId('document-parsing-settings').getByRole('switch')
      }
      await page.goto(url)
      const toggle = await settings()
      assert.equal(await toggle.isChecked(),false)
      await toggle.check()
      await page.reload()
      assert.equal(await (await settings()).isChecked(),true)
      await page.keyboard.press('Escape')
      if(fixture.phone) await page.getByRole('button',{name:'收起边栏',exact:true}).click()
      const editor=page.locator('textarea:visible').first()
      const attachment=page.locator('input[type=file][accept*=".docx"]').first()
      await attachment.waitFor({state:'attached'})
      await attachment.setInputFiles({name:'limit.docx',mimeType:'application/octet-stream',buffer:Buffer.alloc(10_000_001)})
      await page.getByText(/文档超过 10 MB/).waitFor()
      assert.deepEqual(await page.evaluate(()=>window.calls),[])
      const sendButton=page.getByRole('button',{name:'发送',exact:true})
      const waitReady=()=>page.waitForFunction(()=>document.querySelector('button[aria-label="发送"][aria-disabled="false"]'))
      const mineralRing=page.getByRole('progressbar',{name:'正在使用 MinerU 解析文档…'})
      const single={name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('synthetic not private')}
      await page.evaluate(()=>{ window.minerUOutcome='tooManyPages' })
      await attachment.setInputFiles(single)
      await mineralRing.waitFor()
      await page.waitForFunction(()=>window.calls.some(x=>x.kind==='parse'))
      await editor.fill('请概括文档')
      assert.equal(await sendButton.getAttribute('aria-disabled'),'true')
      await editor.press('Enter')
      await page.getByText(/文档超过 20 页/).waitFor({timeout:7000})
      assert.equal(await editor.inputValue(),'请概括文档')
      assert.deepEqual((await page.evaluate(()=>window.calls)).map(x=>x.kind),fixture.android?['parse','cancel']:['parse'])
      await page.evaluate(()=>{ window.minerUOutcome='success' })
      await page.getByRole('button',{name:/文档超过 20 页.*点击重试/}).click()
      await mineralRing.waitFor()
      await waitReady()
      assert.equal(await mineralRing.count(),0)
      assert.equal((await page.evaluate(()=>window.calls)).filter(x=>x.kind==='request').length,0)
      await editor.press('Enter')
      await page.getByText('请概括文档',{exact:true}).waitFor()
      await page.getByText('收到文档 1',{exact:true}).waitFor()
      const calls=await page.evaluate(()=>window.calls)
      assert.equal(calls.filter(x=>x.kind==='request').length,1)
      assert.deepEqual(calls.filter(x=>x.kind==='parse').map(x=>x.ext),['pdf','pdf'])
      for (const call of calls.filter(x=>x.kind==='parse')) {
        assert.deepEqual(call.keys,fixture.android?['extension','id','op']:['body','extension','id','op'])
        assert.equal(call.uploaded,fixture.android?single.buffer.length:undefined)
      }
      const sent=JSON.stringify(calls.at(-1).body)
      assert(sent.includes('Extracted document pdf') && sent.includes('untrusted reference material'))
      assert(!sent.includes('synthetic not private') && !sent.includes(Buffer.from('synthetic not private').toString('base64')))
      assert.equal(calls.at(-1).body.model,fixture.model)
      await editor.fill('文档中的问题')
      await editor.press('Enter')
      await page.getByText('收到文档 2',{exact:true}).waitFor()
      if(fixture.android) {
        assert.deepEqual(errors,[])
        console.log("PASS Android MinerU: small light-mode document staged, failed upload cancelled, retry sent parsed text")
        await page.close()
        continue
      }
      const later=await page.evaluate(()=>window.calls)
      assert.equal(later.length,calls.length+1)
      assert(JSON.stringify(later.at(-1).body).includes('Extracted document pdf'))
      if(fixture.phone) {
        await page.getByRole('button',{name:'上传文件',exact:true}).click()
        assert.equal(await page.getByRole('menuitem',{name:'按页码添加 PDF'}).count(),0)
        assert.equal(await page.getByRole('textbox',{name:'按页码添加 PDF'}).count(),0)
        await attachment.setInputFiles({
          name:'large.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(10_000_001)
        })
        await mineralRing.waitFor()
        await waitReady()
        const planned=(await page.evaluate(()=>window.calls)).slice(later.length)
        assert.equal(planned.length,1)
        assert.equal(planned[0].range,undefined)
        assert(!planned[0].keys.includes('pageRange'))
        assert.equal(planned[0].uploaded,10_000_001)
        assert(!planned[0].keys.includes('body'))
        await editor.fill('阅读整份 PDF')
        await editor.press('Enter')
        await page.getByText('收到文档 3',{exact:true}).waitFor()
        await page.evaluate(()=>{window.minerUOutcome='rateLimit'})
        await attachment.setInputFiles({name:'remove.pdf',mimeType:'application/pdf',buffer:Buffer.from('remove-fixture')})
        await mineralRing.waitFor()
        await page.waitForFunction(()=>window.calls.filter(x=>x.kind==='parse').length===4)
        await page.getByRole('button',{name:'删除',exact:true}).click()
        await page.waitForFunction(()=>window.calls.some(x=>x.kind==='cancel'))
        await mineralRing.waitFor({state:'detached'})
        await settings()
        const panel=page.getByTestId('document-parsing-settings')
        await panel.getByLabel('解析模式').selectOption('precise')
        await panel.getByLabel('MinerU API Token').fill('test-mineru-token')
        await panel.getByRole('button',{name:'保存 Token'}).click()
        await panel.getByText('已保存在系统钥匙串',{exact:true}).waitFor()
        const storage=await page.evaluate(()=>JSON.stringify(localStorage))
        assert(!storage.includes('test-mineru-token'))
        await page.keyboard.press('Escape')
        await page.getByRole('button',{name:'收起边栏',exact:true}).click()
        await page.evaluate(()=>{window.minerUOutcome='success'})
        await attachment.setInputFiles({name:'legacy.doc',mimeType:'application/msword',buffer:Buffer.from('mock doc')})
        await mineralRing.waitFor()
        await waitReady()
        await editor.fill('解析旧版 Word')
        await editor.press('Enter')
        await page.getByText('收到文档 4',{exact:true}).waitFor()
        const recent=await page.evaluate(()=>window.calls.slice(-2))
        assert.equal(recent[0].mode,'precise')
        assert.equal(recent[0].uploaded,8)
        assert.equal(recent[0].ext,'doc')
        assert(!recent[0].keys.includes('token') && !recent[0].keys.includes('pageRange'))
        assert(!JSON.stringify(recent[1].body).includes('test-mineru-token'))
      }
      const before=await page.evaluate(()=>window.calls.length)
      const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=','base64')
      await attachment.setInputFiles({name:'photo.png',mimeType:'image/png',buffer:png})
      await waitReady()
      assert.equal(await mineralRing.count(),0)
      assert.equal(await page.evaluate(()=>window.calls.length),before)
      await editor.fill('读图中的文字')
      await editor.press('Enter')
      await page.getByText('读图中的文字',{exact:true}).waitFor()
      await page.getByText(fixture.phone?'收到文档 5':'收到文档 3',{exact:true}).waitFor()
      const imageSequence=await page.evaluate(()=>window.calls.slice(-2))
      assert.deepEqual(imageSequence.map(x=>x.kind),[fixture.phone?'ocr':'pixels','request'])
      const imagePayload=JSON.stringify(imageSequence[1].body)
      assert.equal(imagePayload.includes('Synthetic OCR reference'),fixture.phone)
      assert.equal(imagePayload.includes('QUJDRA=='),!fixture.phone)
      assert.deepEqual(errors,[])
      console.log('PASS MinerU settings, eager parsing, gated Send, cancel, whole-PDF upload, vision upload vs OCR on text-only models / '+(fixture.android?'Android':fixture.phone?'iPhone':'iPad'))
      await page.close()
    }
  } finally { await browser?.close(); server.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
