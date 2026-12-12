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
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath, headless:true, args:['--disable-background-networking'] })
  try {
    for (const name of ['iPhone','iPad']) {
      const phone = name === 'iPhone'
      const page = await browser.newPage({
        viewport:phone ? {width:390,height:844} : {width:1024,height:768},
        isMobile:true, hasTouch:true, locale:'zh-CN',
        userAgent:phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X)', 
      })
      const errors = []
      page.on('pageerror', e => errors.push(String(e)))
      await page.route('**/*', r => r.request().url().startsWith(origin+'/') ? r.continue() : r.abort())
      await page.addInitScript(() => {
        window.updateOps = []
        window.downloadFails = false
        window.localReads = 0
        window.waitMs = 300_000
        window.localReply = JSON.parse(sessionStorage.getItem('mock-host-local-version') || 'null') ?? {phase:'idle',current:'0.1.7',currentBuild:'9'}
        window.updateReply = {state:'available',current:'0.1.7',currentBuild:'9',version:'0.1.7',build:'10',notes:'模拟更新'}
        window.webkit = {messageHandlers:{seekDeck:{postMessage:async m => {
          if(m.op === 'status') return {ready:true,officialKeyReady:true,epoch:'qa',mode:'official',model:'deepseek-flash',format:'messages'}
          if(m.op === 'location') return {status:'denied'}
          if(m.op === 'modelConnections') return {connections:[]}
          if(m.op === 'appUpdateLocalStatus') { window.localReads++; return window.localReply }
          if(m.op === 'appUpdateCheck') { window.updateOps.push(m); return window.updateReply }
          if(m.op === 'appUpdateDownload') {
            window.updateOps.push(m)
            if(window.downloadFails) throw Error('update-integrity')
            window.emitProgress = patch=>window.seekDeckReceive({id:m.id,type:'updateProgress',...patch})
            return await new Promise(resolve=>{window.finishDownload=()=>{
              window.localReply = {phase:'pending',current:'0.1.7',currentBuild:'9',deadlineMs:Date.now()+window.waitMs}
              resolve(window.localReply)
            }})
          }
          return true
        }}}}
      })
      await page.goto(origin)
      if(phone) await page.getByRole('button',{name:'打开边栏'}).click()
      await page.getByRole('button',{name:'设置',exact:true}).click()
      const cell = page.getByTestId('app-update')
      const viewAbout = async () => {
        await page.getByRole(phone?'button':'tab',{name:'关于应用',exact:true}).click()
        await cell.locator('summary').click()
      }
      assert.equal(await cell.count(),0,'App Update is absent from initial chooser or General')
      await viewAbout()
      await cell.getByText('发现新版本 0.1.7 (Build 10)').waitFor()
      assert.deepEqual(await page.evaluate(() => window.updateOps), [{op:'appUpdateCheck'}], 'never auto-downloads')
      const check=cell.getByRole('button',{name:'检查更新',exact:true})
      const checkedPosition=await check.boundingBox()
      const download = cell.getByRole('button',{name:'下载更新',exact:true})
      await download.click()
      const meter=cell.getByRole('progressbar')
      const speed=cell.getByTestId('update-download-speed')
      await meter.waitFor()
      assert.equal(await check.count(),0)
      assert.equal(await download.count(),0)
      assert.equal(await meter.evaluate(el=>Boolean(el.parentElement.parentElement.querySelector('[data-testid=installed-app-version]'))),true)
      assert.equal(await meter.getAttribute('aria-valuenow'),null)
      await page.evaluate(()=>window.emitProgress({id:'unrelated',bytes:99,total:100,bytesPerSecond:1234}))
      assert.equal(await meter.getAttribute('aria-valuenow'),null)
      await page.evaluate(()=>window.emitProgress({bytes:524288,total:1048576,bytesPerSecond:524288}))
      await speed.getByText('512 KiB/s',{exact:true}).waitFor()
      assert.equal(await meter.getAttribute('aria-valuenow'),'50')
      const progressGroup=await cell.getByTestId('update-download-progress').boundingBox()
      const circle=await meter.boundingBox()
      const rate=await speed.boundingBox()
      assert(Math.abs(progressGroup.x+progressGroup.width-checkedPosition.x-checkedPosition.width)<4,'progress occupies trailing header slot')
      assert(rate.x>=circle.x+circle.width,'speed to the right of ring')
      if(out)await page.screenshot({path:path.join(out,name+'-Download-Progress.png')})
      await speed.getByText('0 B/s',{exact:true}).waitFor()
      await page.evaluate(()=>window.emitProgress({bytes:786432,total:1048576,bytesPerSecond:1572864}))
      await speed.getByText('1.5 MiB/s',{exact:true}).waitFor()
      assert.equal(await meter.getAttribute('aria-valuenow'),'75')
      await page.evaluate(()=>window.emitProgress({verifying:true}))
      await cell.getByText('正在校验安装包…',{exact:true}).waitFor()
      assert.equal(await meter.getAttribute('aria-valuenow'),'100')
      await page.evaluate(()=>window.finishDownload())
      await cell.getByText('等待 LiveContainer 替换安装，最多确认 5 分钟。').waitFor()
      assert.equal(await meter.count(),0)
      assert.equal(await check.count(),1)
      assert.equal(await download.isEnabled(),false)
      const {id,...downloadRequest}=await page.evaluate(() => window.updateOps[1])
      assert.match(id,/^[a-f0-9-]{36}$/)
      assert.deepEqual(downloadRequest,{op:'appUpdateDownload',version:'0.1.7',build:'10'})
      if(phone) {
        await page.evaluate(() => {
          window.localReply = {phase:'confirmed',current:'0.1.7',currentBuild:'10'}
          window.dispatchEvent(new Event('focus'))
        })
        await cell.getByText('已确认更新，版本信息已刷新。').waitFor()
        assert.equal(await cell.getByTestId('installed-app-version').innerText(), '当前 0.1.7 (Build 10)')
        assert.equal(await download.count(),0)
      } else {
        await page.evaluate(() => {
          window.localReply = {phase:'pending',current:'0.1.7',currentBuild:'9',deadlineMs:Date.now()+300}
          window.dispatchEvent(new Event('focus'))
        })
        await cell.getByText('5 分钟内未确认安装，已停止检测。').waitFor()
        assert.equal(await download.isEnabled(),true)
        await page.evaluate(() => { window.downloadFails = true })
        await download.click()
        await cell.getByText('校验未通过，未打开安装包。').waitFor()
      }
      const reads = await page.evaluate(() => window.localReads)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.waitForTimeout(2200)
      assert.equal(await page.evaluate(() => window.localReads),reads,'terminal state stops polling')
      assert.equal(await page.evaluate(() => window.updateOps.filter(m=>m.op==='appUpdateCheck').length),1,'20s/5m verification does not call the catalog')
      if(phone) {
        await page.evaluate(() => sessionStorage.setItem('mock-host-local-version',
          JSON.stringify({phase:'confirmed',current:'0.1.7',currentBuild:'10'})))
        await page.reload()
        await page.getByRole('button',{name:'打开边栏'}).click()
        await page.getByRole('button',{name:'设置',exact:true}).click()
        await viewAbout()
        await cell.getByText('已确认更新，版本信息已刷新。').waitFor()
        assert.equal(await cell.getByTestId('installed-app-version').innerText(),'当前 0.1.7 (Build 10)')
        assert.equal(await page.evaluate(() => window.localReads),1,'relaunch checks the persisted receipt once')
      }
      assert.deepEqual(errors,[])
      await page.close()
      console.log('PASS '+name+': local version, handoff, terminal state, stopped polling')
    }
  } finally {
    await browser.close()
    server.close()
  }
})().catch(e => { console.error(e); server.close(); process.exitCode=1 })
