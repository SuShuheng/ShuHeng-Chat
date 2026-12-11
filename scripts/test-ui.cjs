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
;(async() => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
    for (const viewport of [{width:390,height:844},{width:1024,height:768}]) {
      const page = await browser.newPage({viewport,locale:'zh-CN', isMobile:viewport.width<500, hasTouch:true})
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
      await installTurnTitleFixture(page)
      await page.addInitScript(() => {
        window.mockRequests=[]
        const encode = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
        window.webkit = {messageHandlers:{seekDeck:{postMessage: async p => {
          if (p.op==='status') return {ready:true,mode:'custom',format:'completions',model:'fixture',epoch:'qa'}
          if (p.op==='settings') return true
          if (p.op==='request') {
            const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p.body),x=>x.charCodeAt(0))))
            window.mockRequests.push({json,epoch:p.epoch,route:p.route})
            const count=window.mockRequests.length
            const id=p.id
            setTimeout(()=>window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'}),20)
            setTimeout(()=>window.seekDeckReceive({type:'data',id,data:encode('data: '+JSON.stringify({choices:[{delta:{content:'测试流 '+count}}]})+'\n\n')}),60)
            setTimeout(()=>{
              window.seekDeckReceive({type:'data',id,data:encode('data: {"choices":[{"finish_reason":"stop"}]}\n\n')})
              window.seekDeckReceive({type:'end',id})
            },120)
          }
          return true
        }}}}
      })
      await page.goto(url)
      const composer=page.locator('textarea:visible').first()
      await composer.fill('第一轮原生桥接模拟')
      await composer.press('Enter')
      await page.getByText('测试流 1',{exact:true}).waitFor()
      await page.waitForTimeout(200)
      await composer.fill('第二轮')
      await composer.press('Enter')
      await page.getByText('测试流 2',{exact:true}).waitFor()
      const sent=await page.evaluate(()=>window.mockRequests)
      assert.equal(sent.length,2)
      assert.equal(sent[1].epoch,'qa')
      assert(sent[1].json.messages.some(m=>m.role==='assistant'&&m.content.includes('测试流 1')))
      assert(sent[1].json.messages.some(m=>m.role==='user'&&m.content==='第二轮'))
      assert.deepEqual(errors,[])
      console.log('PASS full UI width=' + viewport.width + ': 2 turns with streamed replies and history replay')
      await page.close()
    }
  } finally {
    if(browser) await browser.close()
    server.close()
  }
})().catch(e=>{ console.error(e); process.exitCode=1 })
