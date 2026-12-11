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
const fixtures = [
  { label:'phone-portrait', width:390, height:844, top:47, left:0, right:0, bottom:34 },
  { label:'phone-landscape', width:720, height:390, top:0, left:47, right:47, bottom:21 },
  { label:'tablet', width:1024, height:768, top:24, left:0, right:0, bottom:20 },
]
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
    for (const f of fixtures) {
      const phone = f.width < 768
      const page = await browser.newPage({viewport:{width:f.width,height:f.height},locale:'zh-CN',isMobile:phone,hasTouch:true,colorScheme:'light'})
      const errors = []
      page.on('pageerror', e => errors.push(String(e)))
      await page.route('**/*', route => route.request().url().startsWith(origin+'/') ? route.continue() : route.abort())
      await page.addInitScript(() => {
        window.appearances = []
        localStorage.setItem('chat-demo:theme-preference','dark')
        window.webkit = {messageHandlers:{seekDeck:{postMessage: async msg => {
          if (msg.op === 'appearance') window.appearances.push(msg.preference)
          if (msg.op === 'status') return {ready:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'qa'}
          if (msg.op === 'location') return {status:'denied'}
          return true
        }}}}
      })
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{
        top:f.top, bottom:f.bottom, left:f.left, right:f.right
      }})
      await page.goto(origin)
      const textarea = page.locator('textarea:visible').first()
      await textarea.waitFor()
      await page.waitForFunction(() => document.documentElement.style.backgroundColor === 'rgb(21, 21, 23)')
      const frame = await page.locator('main').evaluate(el => {
        const {x,y,width,height} = el.parentElement.getBoundingClientRect()
        return {x,y,width,height,background:getComputedStyle(el.parentElement).backgroundColor}
      })
      assert.deepEqual(frame,{x:0,y:0,width:f.width,height:f.height,background:'rgb(21, 21, 23)'})
      assert((await textarea.boundingBox()).y + (await textarea.boundingBox()).height < f.height - f.bottom)
      if (phone) {
        const open = page.getByRole('button',{name:'打开边栏'})
        const button = await open.boundingBox()
        assert(button.y >= f.top && button.x >= f.left)
        await open.click()
        const brand = await page.getByText('书蘅 Chat',{exact:true}).boundingBox()
        assert(brand.y >= f.top && brand.x >= f.left)
      }
      await page.getByRole('button',{name:'设置',exact:true}).click()
      const dialog = page.getByRole('dialog')
      const overlay = await dialog.evaluate(el => {
        const {x,y,width,height} = el.parentElement.getBoundingClientRect()
        return {x,y,width,height}
      })
      assert.deepEqual(overlay,{x:0,y:0,width:f.width,height:f.height})
      const sheet = await dialog.boundingBox()
      assert(sheet.y >= f.top && sheet.x >= f.left && sheet.x + sheet.width <= f.width - f.right)
      if (out && f.label === 'phone-portrait') await page.screenshot({path:path.join(out,'fullscreen-dark-settings-preview.png')})
      await dialog.getByText('浅色',{exact:true}).click()
      await page.waitForFunction(() => document.documentElement.style.backgroundColor === 'rgb(255, 255, 255)')
      await page.emulateMedia({colorScheme:'dark'})
      assert.equal(await page.evaluate(() => document.body.classList.contains('light')),true)
      await dialog.getByText('跟随系统',{exact:true}).click()
      await page.waitForFunction(() => document.documentElement.style.backgroundColor === 'rgb(21, 21, 23)')
      await page.emulateMedia({colorScheme:'light'})
      await page.waitForFunction(() => document.documentElement.style.backgroundColor === 'rgb(255, 255, 255)')
      assert.deepEqual(await page.evaluate(() => window.appearances),['dark','light','system'])
      assert.deepEqual(errors,[])
      console.log('PASS '+f.label+': edge-to-edge themes, safe controls and settings, system preference')
      await page.close()
    }
  } finally { if (browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
