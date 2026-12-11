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
  const iphone='Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1'
  let browser
  try {
    browser=await chromium.launch({executablePath,headless:true})
    const desktopIPad='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15'
    for(const size of [{width:390,height:844},{width:844,height:390},{width:744,height:1133}]){
      const ipad=size.height===1133
      const page=await browser.newPage({viewport:size,userAgent:ipad?desktopIPad:iphone,isMobile:true,hasTouch:true,locale:'zh-CN'})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
      await page.addInitScript((ipad) => {
        if (ipad) Object.defineProperty(navigator,'maxTouchPoints',{value:5})
        window.webkit={messageHandlers:{seekDeck:{postMessage:async m=>m.op==='status'
          ? {ready:true,officialKeyReady:true,mode:'custom',format:'completions',model:'qa',epoch:'qa'}
          : {status:'denied'}}}}
      },ipad)
      await page.goto(url)
      await page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{
          const request=indexedDB.open('chat-demo',11)
          request.onupgradeneeded=()=>{for(const name of ['sessions','sessionSummaries','files','sessionsStaging','filesStaging']){
            if(request.result.objectStoreNames.contains(name))continue
            const store=request.result.createObjectStore(name,{keyPath:'id'})
            if(name==='sessionSummaries')store.createIndex('fileIds','fileIds',{multiEntry:true})
          }}
          request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error)
        })
        const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
        const record={id:'drawer-fixture',title:'抽屉界面测试',createdAt:Date.now(),updatedAt:Date.now()}
        tx.objectStore('sessionSummaries').put({...record,fileIds:[]})
        tx.objectStore('sessions').put({...record,messages:[{id:'question',role:'user',content:'手机方向测试',files:[],createdAt:Date.now()}]})
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
        db.close()
      })
      await page.reload()
      const portrait=size.height>=size.width
      const right=page.locator('#conversation-details')
      const rightToggle=page.getByRole('button',{name:'对话分支',exact:true})
      if (ipad) {
        assert.equal(await page.locator('html[data-compact-layout]').count(),0)
        await page.locator('[data-session-id="drawer-fixture"]').click()
      } else {
        assert.equal(await page.locator('html').getAttribute('data-phone-layout'),'true')
        const left=page.locator('[data-mobile-drawer="left"]')
        const leftToggle=page.getByRole('button',{name:'打开边栏',exact:true})
        await leftToggle.tap()
        await left.waitFor({timeout:2200})
        const leftBox=await left.boundingBox()
        assert(Math.abs(size.width-leftBox.x-leftBox.width-48)<=1)
        await page.touchscreen.tap(size.width-24,Math.round(size.height/2))
        await left.waitFor({state:'detached'})
        await leftToggle.tap()
        await left.locator('[data-session-id="drawer-fixture"]').tap()
        await left.waitFor({state:'detached',timeout:2200})
      }
      await rightToggle.tap()
      await right.waitFor({timeout:2200})
      assert.equal(await right.getAttribute('data-fullscreen-details'),portrait?'true':null)
      assert.equal(await page.locator('[data-mobile-drawer-mask]').count(),0)
      if(portrait){
        const dims=await right.boundingBox()
        assert.equal(dims.width,size.width)
        const grip=await page.locator('[data-right-pane-grip]').boundingBox()
        assert(grip && grip.width<=25)
        const pointer=await page.context().newCDPSession(page)
        const x=Math.round(grip.x+grip.width/2),y=Math.round(grip.y+grip.height/2)
        await pointer.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
        await pointer.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+85,y:y+2,id:1}]})
        await pointer.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }else{
        assert.equal(await page.locator('[data-layout-pane="right"]').count(),1)
        await rightToggle.tap()
      }
      await right.waitFor({state:'detached',timeout:2200})
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS iPhone left drawer retains the 48px strip; iPhone/iPad portrait right pane is fullscreen and grip-swipe closes; iPhone landscape is split')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
