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

;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']})
  try {
    for (const [name,width,height,android] of [['iPhone',390,844,false],['iPad',1024,768,false],['Android',393,851,true]]) {
      const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',hasTouch:true,
        userAgent:name==='iPad'?'Mozilla/5.0 (iPad; CPU iPhone OS 27_2 like Mac OS X)':undefined})
      const errors=[]
      page.on('pageerror', e=>errors.push(e.message))
      await page.route('**/*', r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.clock.install()
      await page.addInitScript(({android})=>{
        window.seekDeckAndroid=android
        if(android)window.seekDeckAndroidSmallestWidth=393
        window.ops=[]
        window.release=typeof sessionStorage.mockOffer==='string' ? JSON.parse(sessionStorage.mockOffer) :
          {state:'latest',current:'0.2.0',currentBuild:'8'}
        window.current=JSON.parse(sessionStorage.mockCurrent||'null') || {phase:'idle',current:'0.2.0',currentBuild:'8'}
        window.webKitProof=[]
        window.webkit={messageHandlers:{seekDeck:{postMessage:async m=>{
          if(m.op==='status')return {ready:true,officialKeyReady:true,epoch:'qa',mode:'official',model:'deepseek-flash',format:'messages'}
          if(m.op==='location')return {status:'denied'}
          if(m.op==='modelConnections')return {connections:[]}
          if(m.op==='appUpdateLocalStatus')return window.current
          if(m.op==='appUpdateCheck'){window.ops.push(m);return window.release}
          if(m.op==='appUpdateDownload'){
            window.ops.push(m)
            if(window.integrityError)throw Error('update-integrity')
            window.emitProgress=value=>window.seekDeckReceive({id:m.id,type:'updateProgress',...value})
            return await new Promise(resolve=>{window.install=()=>{
              window.webKitProof.push(android?'apk-installer':'ipa-share')
              const result=android ? window.current :
                {phase:'pending',current:'0.2.0',currentBuild:'8',deadlineMs:Date.now()+300000}
              window.current=result
              resolve(result)
            }})
          }
          return true
        }}}}
      },{android})
      await page.goto(origin)
      const prompt=page.getByTestId('app-update-prompt')
      const checkCount=()=>page.evaluate(()=>window.ops.filter(x=>x.op==='appUpdateCheck').length)
      const downloads=()=>page.evaluate(()=>window.ops.filter(x=>x.op==='appUpdateDownload'))
      const newRelease={state:'available',current:'0.2.0',currentBuild:'8',version:'0.2.0',build:'9',
        notes:'新增版本提醒，可在弹窗查看更新内容。\n支持直接下载并交给系统安装。'}
      await page.waitForFunction(()=>window.ops && document.querySelector('main button'))
      await page.clock.fastForward(6000)
      await page.waitForFunction(()=>window.ops.some(x=>x.op==='appUpdateCheck'))
      assert.equal(await prompt.count(),0,'latest does not prompt')
      assert.equal(await checkCount(),1)
      await page.evaluate(val=>{window.release=val;sessionStorage.mockOffer=JSON.stringify(val)},newRelease)
      const settings=page.getByRole('button',{name:'设置',exact:true})
      if(!await settings.isVisible())await page.getByRole('button',{name:'打开边栏'}).click()
      await settings.click()
      await page.clock.fastForward(5*60_000+1000)
      assert.equal(await prompt.count(),0,'does not stack over settings')
      await page.locator('[data-section=about]').click()
      const about=page.getByTestId('app-update')
      await about.locator('summary').click()
      await about.getByText('发现新版本 0.2.0 (Build 9)').waitFor()
      await page.evaluate(()=>{window.release={state:'latest',current:'0.2.0',currentBuild:'8'}})
      await about.getByRole('button',{name:'检查更新'}).click()
      await about.getByText('已是最新版本').waitFor()
      const setup=page.getByRole('dialog').filter({has:page.locator('[data-section=general]')})
      await page.keyboard.press('Escape')
      await setup.waitFor({state:'hidden'})
      await page.clock.fastForward(1000)
      assert.equal(await prompt.count(),0,'latest manual result retracts deferred offer')
      await page.evaluate(val=>{window.release=val},newRelease)
      await page.clock.fastForward(62000)
      await prompt.waitFor()
      assert.equal(await prompt.getByTestId('update-release-notes').textContent(),newRelease.notes)
      assert.equal(await prompt.locator('img').count(),0,'release notes are rendered as text only')
      assert.equal((await downloads()).length,0,'never starts a silent download')
      // An overlay opened by another app action must reclaim the modal slot without snoozing the offer.
      await page.evaluate(()=>{
        const overlay=document.createElement('dialog')
        overlay.id='mock-external-dialog'
        overlay.textContent='另一个操作'
        document.body.append(overlay)
        overlay.showModal()
      })
      await prompt.waitFor({state:'hidden'})
      await page.evaluate(()=>document.querySelector('#mock-external-dialog').remove())
      await page.clock.fastForward(600)
      await prompt.waitFor()
      if(out)await page.screenshot({path:path.join(out,name+'-Update-Prompt.png'),animations:'disabled'})
      await prompt.getByRole('button',{name:'一会再说'}).click()
      await prompt.waitFor({state:'hidden'})
      await page.clock.fastForward(5*60_000+1000)
      assert.equal(await prompt.count(),0,'same launch and version stays dismissed')
      const untrusted={...newRelease,notes:'<img src=x onerror=alert(1)>'}
      await page.evaluate(val=>{sessionStorage.mockOffer=JSON.stringify(val)},untrusted)
      await page.reload()
      await page.waitForFunction(()=>window.ops && document.querySelector('main button'))
      await page.clock.fastForward(7000)
      await prompt.waitFor()
      assert.equal(await prompt.getByTestId('update-release-notes').textContent(),untrusted.notes)
      assert.equal(await prompt.locator('img').count(),0)
      await page.evaluate(()=>{window.integrityError=true})
      await prompt.getByRole('button',{name:'立马更新'}).click()
      await prompt.getByRole('alert').getByText('安装包校验未通过，未打开安装器。').waitFor()
      assert.equal(await page.evaluate(()=>window.webKitProof.length),0)
      await page.evaluate(()=>{window.integrityError=false})
      await prompt.getByRole('button',{name:'重试'}).click()
      await prompt.getByRole('progressbar').waitFor()
      await page.evaluate(()=>window.emitProgress({bytes:1024,total:4096,bytesPerSecond:512}))
      await prompt.getByText('正在下载安装包… 25%').waitFor()
      assert.equal(await prompt.getByRole('button',{name:'一会再说'}).isEnabled(),false)
      await page.evaluate(()=>window.emitProgress({verifying:true}))
      await prompt.getByText('正在校验安装包… 100%').waitFor()
      await page.evaluate(()=>window.install())
      await prompt.waitFor({state:'hidden'})
      const reqs=await downloads()
      assert.equal(reqs.length,2)
      assert(reqs.every(r=>r.version==='0.2.0' && r.build==='9'))
      assert.deepEqual(await page.evaluate(()=>window.webKitProof),[android?'apk-installer':'ipa-share'])
      await page.evaluate(()=>{sessionStorage.mockCurrent=JSON.stringify({phase:'idle',current:'0.2.0',currentBuild:'9'})})
      await page.reload()
      await page.waitForFunction(()=>window.ops && document.querySelector('main button'))
      await page.clock.fastForward(7000)
      await page.waitForFunction(()=>window.ops.some(x=>x.op==='appUpdateCheck'))
      assert.equal(await prompt.count(),0,'installed build suppresses an outdated offer')
      assert.deepEqual(errors,[])
      console.log('PASS '+name+': periodic discovery, dialog safety, notes, snooze per launch, integrity, progress, handoff and stale-catalog guard')
      await page.close()
    }
  } finally { await browser.close();server.close() }
})().catch(error=>{console.error(error);server.close();process.exitCode=1})
