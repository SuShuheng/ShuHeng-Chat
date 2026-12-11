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
;(async() => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true})
    const page = await browser.newPage({viewport:{width:390,height:844},locale:'zh-CN',isMobile:true,hasTouch:true})
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
    await page.addInitScript(() => {
      window.webkit = {messageHandlers:{seekDeck:{postMessage: async msg => msg.op==='status'
        ? {ready:true,mode:'custom',format:'completions',model:'fixture',epoch:'test'}
        : {status:'denied'}}}}
    })
    await page.goto(url)
    const menu = page.getByRole('button',{name:'打开边栏'})
    const settings = page.getByRole('button',{name:'设置',exact:true})
    await menu.waitFor()
    const cdp = await page.context().newCDPSession(page)
    const touch = (type,x,y,extra = false) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:
      [{x,y,id:0},...(extra?[{x:x+7,y:y+20,id:1}]:[])]})
    const swipe = async ([x0,y0],[x1,y1],extra = false) => {
      await touch('touchStart',x0,y0,extra)
      for (const progress of [.15,.4,.7,1]) {
        await touch('touchMove',x0+progress*(x1-x0),y0+progress*(y1-y0),extra)
      }
      await touch('touchEnd')
    }
    for (const [from,to,two] of [
      [[70,300],[185,300],false],
      [[10,300],[49,300],false],
      [[10,300],[25,450],false],
    ]) {
      await swipe(from,to,two)
      assert.equal(await settings.count(),0)
    }
    await page.evaluate(() => {
      const dialog = document.createElement('div')
      dialog.role = 'dialog'
      dialog.setAttribute('aria-modal','true')
      dialog.style.cssText = 'position:fixed;inset:0;z-index:99999'
      dialog.id = 'edge-swipe-fixture'
      document.body.append(dialog)
    })
    await swipe([10,300],[150,300])
    assert.equal(await settings.count(),0)
    await page.evaluate(() => document.getElementById('edge-swipe-fixture').remove())
    await swipe([10,300],[150,315])
    await settings.waitFor({timeout:2000})
    await page.touchscreen.tap(370,300)
    await settings.waitFor({state:'detached',timeout:2000})
    await menu.tap()
    await settings.waitFor({timeout:2000})
    await page.touchscreen.tap(370,300)
    await settings.waitFor({state:'detached',timeout:2000})
    await swipe([10,300],[140,300],true)
    assert.equal(await settings.count(),0)
    const tablet = await browser.newPage({viewport:{width:1024,height:768},locale:'zh-CN',hasTouch:true})
    await tablet.addInitScript(() => {
      window.webkit = {messageHandlers:{seekDeck:{postMessage: async msg => msg.op==='status'
        ? {ready:true,mode:'custom',format:'completions',model:'fixture',epoch:'test'}
        : {status:'denied'}}}}
    })
    await tablet.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
    await tablet.goto(url)
    const tabletSettings = tablet.getByRole('button',{name:'设置',exact:true})
    await tabletSettings.waitFor({timeout:3000})
    const tabletCdp = await tablet.context().newCDPSession(tablet)
    await tabletCdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:10,y:300}]})
    await tabletCdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:150,y:300}]})
    await tabletCdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    assert.equal(await tabletSettings.count(),1)
    assert.equal(await tablet.getByRole('button',{name:'打开边栏'}).count(),0)
    assert.deepEqual(errors,[])
    console.log('PASS one-finger edge open, plain tab/button, and off-edge, short, vertical, two-finger, modal and tablet guards')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
