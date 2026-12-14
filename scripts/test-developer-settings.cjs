const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath, screenshots] = process.argv.slice(2)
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
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+server.address().port
  let browser
  try {
    browser=await chromium.launch({executablePath,headless:true})
    for (const [phone,android] of [[true,false],[false,false],[true,true],[false,true]]) {
      const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1024,height:768},isMobile:true,hasTouch:true,
        userAgent:android?'Mozilla/5.0 (Linux; Android 13; WebView) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36':phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X)'})
      page.setDefaultTimeout(10000)
      await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
      await page.addInitScript(({android,phone})=>{
        if(android){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=phone?390:768}
        localStorage.setItem('chat-demo:locale','zh-CN')
        window.calls=[]
        const data=()=>JSON.parse(localStorage.getItem('developer-mock-fixture')??'{"enabled":false,"entries":[]}')
        window.fakeEvent=(event)=>{
          const state=data()
          if(state.enabled){state.entries.push(event);state.revision=(state.revision??0)+1;localStorage.setItem('developer-mock-fixture',JSON.stringify(state))}
        }
        window.webkit={messageHandlers:{seekDeck:{postMessage:async m=>{
          if(m.op==='status')return {ready:true,registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages',epoch:'test'}
          if(m.op==='modelConnections') return {connections:[],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
          if(!m.op.startsWith('diagnostic'))return true
          window.calls.push(m)
          const state=data()
          if(m.op==='diagnosticStatus') {
            const revision=state.revision??0
            const unchanged=m.knownRevision===revision
            return { enabled:state.enabled, entries:state.enabled&&!unchanged?state.entries:[], revision, unchanged,
              storedBytes:new TextEncoder().encode(JSON.stringify(state.entries)).length, maxBytes:1000000 }
          }
          if(m.op==='diagnosticSetEnabled') {state.enabled=m.enabled; state.revision=(state.revision??0)+1; localStorage.setItem('developer-mock-fixture',JSON.stringify(state));return true}
          if(m.op==='diagnosticClear'){state.entries=[];state.revision=(state.revision??0)+1;localStorage.setItem('developer-mock-fixture',JSON.stringify(state));return true}
          if(m.op==='diagnosticExport')return true
          return false
        }}}}
      },{android,phone})
      await page.goto(url)
      if (android) await page.waitForFunction(() => window.seekDeckAndroidChatReady === true)
      else assert.equal(await page.evaluate(() => window.seekDeckAndroidChatReady), undefined)
      async function settings(){
        if(phone)await page.getByRole('button',{name:'打开边栏'}).click()
        await page.getByRole('button',{name:'设置',exact:true}).click()
        await page.getByRole(phone?'button':'tab',{name:'开发者',exact:true}).click()
        await page.getByTestId('developer-mode-group').locator('summary').click()
        return page.getByTestId('developer-settings')
      }
      const panel=await settings()
      const toggle=panel.getByRole('switch',{name:'开发者模式'})
      const logs=panel.getByRole('region',{name:'报错日志'})
      assert.equal(await toggle.isChecked(),false)
      assert.equal(await logs.count(),0)
      await toggle.check()
      await page.getByTestId('developer-log-group').locator('summary').click()
      await logs.waitFor()
      assert(await panel.getByRole('button',{name:'导出 .log'}).isDisabled())
      await page.evaluate(()=>{
        window.fakeEvent({area:'mineru',event:'submit',time:Date.now(),bytes:6600000})
        window.fakeEvent({area:'mineru',event:'upload',time:Date.now()+1,detail:'uploadSignatureRejected',status:403,operation:'mineruStoragePut',method:'PUT',span:172})
      })
      await logs.getByText(/HTTP 403/).waitFor()
      await logs.getByText(/mineruStoragePut.*PUT.*#172/).waitFor()
      await page.evaluate(()=>window.fakeEvent({area:'api',event:'streamStopped',operation:'chat',
        ...(window.seekDeckAndroid?{trace:173}:{span:173}),detail:'replayJobByteLimit',frames:3021,lastDataAgoMs:124,time:Date.now()+2}))
      await logs.getByText(/#173.*frames 3021.*last data 124/).waitFor()
      await page.getByTestId('developer-log-group').locator('summary').getByText(/1 MB/).waitFor()
      assert(await page.evaluate(()=>window.calls.some(x=>x.op==='diagnosticStatus'&&Number.isInteger(x.knownRevision))))
      if(screenshots)await page.screenshot({path:path.join(screenshots,(android?(phone?'android-phone':'android-tablet'):(phone?'iPhone':'iPad'))+'-logs-1mb.png')})
      await page.evaluate(()=>{
        const now=Date.now()
        for(let i=0;i<380;i++)window.fakeEvent({area:'api',event:'finished',operation:'chatSyncRead',time:now+i,code:i})
      })
      await logs.getByText(/code 379/).waitFor()
      assert.equal(await logs.locator('li').count(),120)
      for(let i=0;i<3;i++) {
        const older=panel.getByText('加载更早的日志',{exact:true})
        await older.evaluate(el=>el.click())
      }
      assert.equal(await logs.locator('li').count(),383)
      await logs.getByText(/HTTP 403/).waitFor()
      await panel.getByText('仅看错误').click()
      assert.equal(await logs.getByText('mineru.submit').count(),0)
      await panel.getByRole('button',{name:'导出 .log'}).click()
      await page.waitForFunction(()=>window.calls.some(x=>x.op==='diagnosticExport'))
      assert.deepEqual((await page.evaluate(()=>window.calls)).find(x=>x.op==='diagnosticExport'),{op:'diagnosticExport'})
      await page.evaluate(()=>window.dispatchEvent(new ErrorEvent('error',{message:'DO_NOT_CAPTURE_PRIVATE_PROMPT',filename:'https://private'})))
      await page.waitForFunction(()=>window.calls.some(x=>x.op==='diagnosticScriptFault'))
      assert.deepEqual((await page.evaluate(()=>window.calls)).find(x=>x.op==='diagnosticScriptFault'),{op:'diagnosticScriptFault',kind:'error'})
      await page.reload()
      if (android) await page.waitForFunction(() => window.seekDeckAndroidChatReady === true)
      await settings()
      await page.getByTestId('developer-log-group').locator('summary').click()
      // After reload only the newest page is drawn. The error filter searches all retained rows.
      await panel.getByText('仅看错误').click()
      await logs.getByText(/HTTP 403/).waitFor()
      await panel.getByRole('button',{name:'清除日志',exact:true}).click()
      await panel.getByRole('button',{name:'确认清除'}).click()
      await panel.getByText('暂无符合条件的日志。').waitFor()
      await toggle.uncheck()
      await logs.waitFor({state:'detached'})
      await page.close()
      console.log('PASS developer logs toggle, poll, filter, native export, sanitization, reopen, clear and hide / '+(android?(phone?'Android phone':'Android tablet'):(phone?'iPhone':'iPad')))
    }
  } finally { await browser?.close(); server.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
