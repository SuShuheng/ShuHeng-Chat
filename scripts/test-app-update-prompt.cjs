const { chromium, webkit } = require('playwright-core')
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
  const useWebKit=process.env.UPDATE_PROMPT_BROWSER==='webkit'
  const browser=await (useWebKit?webkit:chromium).launch({executablePath,headless:true,
    ...(useWebKit?{}:{args:['--disable-background-networking']})})
  try {
    for (const [name,width,height,android,tablet] of [
      ['iPhone',390,844,false,false],['iPad',1024,768,false,true],
      ['Android',393,851,true,false],['Android-Tablet',1024,760,true,true],
    ]) {
      const userAgent=android ? 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/137.0.0.0'
        +(tablet?'':' Mobile')+' Safari/537.36' :
        'Mozilla/5.0 ('+(tablet?'iPad; CPU OS':'iPhone; CPU iPhone OS')+' 27_2 like Mac OS X) AppleWebKit/605.1.15'
      const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',hasTouch:true,isMobile:true,
        colorScheme:'light',reducedMotion:'reduce',userAgent})
      const errors=[]
      page.on('pageerror', e=>errors.push(e.message))
      await page.route('**/*', r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.clock.install()
      await page.addInitScript(({android,tablet})=>{
        window.seekDeckAndroid=android
        if(android)window.seekDeckAndroidSmallestWidth=tablet?760:393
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
      },{android,tablet})
      await page.goto(origin)
      const prompt=page.getByTestId('app-update-prompt')
      const checkCount=()=>page.evaluate(()=>window.ops.filter(x=>x.op==='appUpdateCheck').length)
      const downloads=()=>page.evaluate(()=>window.ops.filter(x=>x.op==='appUpdateDownload'))
      const newRelease={state:'available',current:'0.2.0',currentBuild:'8',version:'0.2.0',build:'9',
        notes:'• 优化更新弹窗与下载进度展示。\n• 平板历史记录支持悬浮打开。\n• 改进长时间思考时的状态显示。'}
      const appReady=()=>page.waitForFunction(()=>window.seekDeckUIReady &&
        (!window.seekDeckAndroid || window.seekDeckAndroidChatReady) && document.querySelector('main button'))
      await appReady()
      await page.clock.fastForward(6000)
      await page.waitForFunction(()=>window.ops.some(x=>x.op==='appUpdateCheck'))
      assert.equal(await prompt.count(),0,'latest does not prompt')
      assert.equal(await checkCount(),1)
      await page.evaluate(val=>{window.release=val;sessionStorage.mockOffer=JSON.stringify(val)},newRelease)
      await page.locator('[data-glass-tab=settings]').click()
      await page.clock.fastForward(5*60_000+1000)
      assert.equal(await prompt.count(),0,'does not stack over settings')
      await page.getByRole(tablet?'tab':'button',{name:'关于应用',exact:true}).click()
      const about=page.getByTestId('app-update')
      if(!await about.locator('summary').evaluate(el=>el.parentElement.open)) await about.locator('summary').click()
      await about.getByText('发现新版本 0.2.0 (Build 9)').waitFor()
      await page.evaluate(()=>{window.release={state:'latest',current:'0.2.0',currentBuild:'8'}})
      await about.getByRole('button',{name:'检查更新'}).click()
      await about.getByText('已是最新版本').waitFor()
      const chatTab=page.locator('[data-glass-tab=chat]')
      await chatTab.click()
      await about.waitFor({state:'hidden'})
      await page.clock.fastForward(1000)
      assert.equal(await prompt.count(),0,'latest manual result retracts deferred offer')
      await page.evaluate(val=>{window.release=val},newRelease)
      await page.clock.fastForward(62000)
      await prompt.waitFor()
      assert.equal(await prompt.getByTestId('update-release-notes').textContent(),newRelease.notes)
      assert.equal(await prompt.locator('img').count(),0,'release notes are rendered as text only')
      assert.equal((await downloads()).length,0,'never starts a silent download')
      assert.equal(await prompt.getAttribute('aria-modal'),'true')
      await page.getByRole('dialog',{name:'有新版本可更新'}).waitFor()
      await prompt.getByRole('region',{name:'更新内容'}).waitFor()
      const later=prompt.getByRole('button',{name:'一会再说'})
      assert.equal(await later.evaluate(el=>document.activeElement===el),true,'optional action gets initial keyboard focus')
      const light=await prompt.evaluate(el=>getComputedStyle(el).color)
      assert.equal(await prompt.evaluate(el=>getComputedStyle(el).animationName),'none','reduced motion is respected')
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
      await chatTab.focus()
      await page.clock.fastForward(600)
      await prompt.waitFor()
      if(out)await page.screenshot({path:path.join(out,name+'-Update-Light.png'),animations:'disabled'})
      await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
      await page.waitForFunction(()=>document.body.hasAttribute('data-ds-dark-theme'))
      assert.notEqual(await prompt.evaluate(el=>getComputedStyle(el).color),light,'dark material follows system')
      if(out)await page.screenshot({path:path.join(out,name+'-Update-Dark.png'),animations:'disabled'})
      await later.click()
      await prompt.waitFor({state:'hidden'})
      assert.equal(await chatTab.evaluate(el=>document.activeElement===el),true,'focus returns to prior app control')
      await page.clock.fastForward(5*60_000+1000)
      assert.equal(await prompt.count(),0,'same launch and version stays dismissed')
      const untrusted={...newRelease,notes:'<img src=x onerror=alert(1)>\n'+'量'.repeat(240)+'\n'+'更新说明的后续行\n'.repeat(160)}
      await page.evaluate(val=>{sessionStorage.mockOffer=JSON.stringify(val)},untrusted)
      await page.reload()
      await appReady()
      await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur()})
      for(let n=0;n<4&&!await prompt.isVisible();n++)await page.clock.fastForward(5000)
      await prompt.waitFor()
      assert.equal(await prompt.getByTestId('update-release-notes').textContent(),untrusted.notes.trim())
      assert.equal(await prompt.locator('img').count(),0)
      await page.setViewportSize({width:480,height:320})
      const content=prompt.getByRole('region',{name:'更新内容'})
      assert(await content.evaluate(el=>el.scrollHeight>el.clientHeight),'long notes scroll in a compact landscape viewport')
      await content.focus()
      await page.keyboard.press('End')
      await page.waitForFunction(selector=>document.activeElement?.matches(selector) &&
        document.activeElement.scrollTop>0,'[role=region][aria-labelledby]')
      const entire=await prompt.boundingBox()
      const actions=await later.boundingBox()
      assert(entire.y>=0&&entire.y+entire.height<=320,'dialog stays within viewport')
      assert(actions.height>=44&&actions.y+actions.height<=320,'footer remains visible and tappable')
      assert.equal(await prompt.evaluate(el=>el.scrollWidth<=el.clientWidth),true,'unbroken content does not overflow')
      await page.evaluate(()=>{window.integrityError=true})
      await prompt.getByRole('button',{name:'立马更新'}).click()
      await prompt.getByRole('alert').getByText('安装包校验未通过，未打开安装器。').waitFor()
      assert.equal(await page.evaluate(()=>window.webKitProof.length),0)
      await page.evaluate(()=>{window.integrityError=false})
      await prompt.getByRole('button',{name:'重试'}).click()
      const bar=prompt.getByRole('progressbar')
      const speed=prompt.getByTestId('update-prompt-download-speed')
      await bar.waitFor()
      assert.equal(await speed.count(),0,'no invented rate before data is received')
      await page.evaluate(()=>window.emitProgress({bytes:1024,total:4096}))
      await prompt.getByRole('status').getByText('正在下载安装包…').waitFor()
      await page.waitForFunction(()=>document.querySelector('#root ~ dialog progress')?.value===25)
      assert.equal(await speed.count(),0,'a single sample without native telemetry has no rate')
      await page.clock.fastForward(750)
      await page.evaluate(()=>window.emitProgress({bytes:2048,total:4096}))
      await speed.waitFor()
      assert.match(await speed.textContent(),/下载速度: 1\.[234567] KiB\/s/,'derive rate from timed live bytes')
      await page.evaluate(()=>window.emitProgress({bytes:3072,total:4096,bytesPerSecond:1572864}))
      await speed.getByText('1.5 MiB/s',{exact:true}).waitFor()
      assert.equal(await bar.evaluate(el=>el.value),75)
      await page.evaluate(()=>window.emitProgress({bytes:2560,total:4096,bytesPerSecond:2097152}))
      assert.match(await speed.textContent(),/1\.5 MiB\/s/,'ignore reordered progress and rate')
      await page.clock.fastForward(2600)
      await speed.waitFor({state:'hidden'})
      assert.equal(await bar.evaluate(el=>el.value),75,'stalled rate expires without altering last percent')
      await page.evaluate(()=>window.emitProgress({bytes:3584,total:4096,bytesPerSecond:1048576}))
      await speed.getByText('1 MiB/s',{exact:true}).waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await prompt.isVisible(),true,'Escape cannot dismiss the active transfer')
      assert.equal(await prompt.getByRole('button',{name:'一会再说'}).isEnabled(),false)
      await page.evaluate(()=>window.emitProgress({verifying:true}))
      await prompt.getByRole('status').getByText('正在校验安装包…').waitFor()
      assert.equal(await speed.count(),0,'verification no longer reports download speed')
      assert.equal(await prompt.getByRole('progressbar').evaluate(el=>el.value),100)
      assert.equal(await prompt.getByRole('progressbar').getAttribute('aria-label'),'正在校验安装包…')
      await page.evaluate(()=>window.install())
      await prompt.waitFor({state:'hidden'})
      const reqs=await downloads()
      assert.equal(reqs.length,2)
      assert(reqs.every(r=>r.version==='0.2.0' && r.build==='9'))
      assert.deepEqual(await page.evaluate(()=>window.webKitProof),[android?'apk-installer':'ipa-share'])
      await page.evaluate(()=>{sessionStorage.mockCurrent=JSON.stringify({phase:'idle',current:'0.2.0',currentBuild:'9'})})
      await page.reload()
      await appReady()
      for(let n=0;n<4&&!await checkCount();n++)await page.clock.fastForward(5000)
      await page.waitForFunction(()=>window.ops.some(x=>x.op==='appUpdateCheck'))
      assert.equal(await prompt.count(),0,'installed build suppresses an outdated offer')
      if(out && !android) {
        await page.evaluate(val=>{
          sessionStorage.setItem('mockOffer',JSON.stringify(val))
          sessionStorage.setItem('mockCurrent',JSON.stringify({phase:'idle',current:'0.2.0',currentBuild:'8'}))
        },newRelease)
        await page.setViewportSize({width,height})
        await page.reload()
        await appReady()
        for(let n=0;n<4&&!await prompt.isVisible();n++)await page.clock.fastForward(5000)
        await prompt.getByRole('button',{name:'立马更新'}).click()
        await page.evaluate(()=>window.emitProgress({bytes:5242880,total:8388608,bytesPerSecond:1572864}))
        await speed.getByText('1.5 MiB/s',{exact:true}).waitFor()
        await page.screenshot({path:path.join(out,name+'-Update-Downloading.png'),animations:'disabled'})
      }
      assert.deepEqual(errors,[])
      console.log('PASS '+name+': periodic discovery, light/dark, compact scrolling, keyboard, dialog safety, snooze, integrity, progress, platform handoff and stale-offer guard')
      await page.close()
    }
  } finally { await browser.close();server.close() }
})().catch(error=>{console.error(error);server.close();process.exitCode=1})
