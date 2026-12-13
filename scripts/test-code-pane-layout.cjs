const { waitForChatDatabase } = require('./mock-chat-db.cjs')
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
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:' + server.address().port
  // Like the app's WKWebView, disable browser-chrome swipe history: the test
  // targets in-app placement and gestures, not Chromium's outer navigation.
  const browser=await chromium.launch({executablePath,headless:true,args:[
    '--overscroll-history-navigation=0',
    '--disable-features=TouchpadOverscrollHistoryNavigation,TouchOverscrollHistoryNavigation,OverscrollHistoryNavigation',
  ]})
  try {
    for (const device of [{
      id:'iPhone',width:390,height:844,
      ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1',
    },{
      id:'iPad mini',width:744,height:1133,
      ua:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15',
    }]) {
      const page=await browser.newPage({viewport:{width:device.width,height:device.height},locale:'zh-CN',hasTouch:true,isMobile:true,userAgent:device.ua})
      page.setDefaultTimeout(9000)
      const errors=[]
      page.on('pageerror',error=>errors.push(String(error)))
      await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
      await page.addInitScript(()=>{
        Object.defineProperty(navigator,'maxTouchPoints',{value:5})
        localStorage.setItem('chat-demo:code-auto-open-html','false')
        window.previewWire=[]
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>{
          if(msg.op==='status') return{ready:true,officialKeyReady:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'test'}
          if(msg.op.startsWith('codePreview')){window.previewWire.push(msg);return true}
          return {status:'denied'}
        }}}}
      })
      await page.goto(url)
      await waitForChatDatabase(page)
      await page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{
          const request=indexedDB.open('chat-demo')
          request.onupgradeneeded = () => request.transaction.abort()
          request.onsuccess=()=>resolve(request.result)
          request.onerror=()=>reject(request.error)
        })
        const now=Date.now()
        const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
        const row={id:'rotation-fixture',title:'预览方向测试',createdAt:now,updatedAt:now}
        const content=[
          '```html','<!doctype html><title>First artifact</title><h1>A</h1>','```','',
          '```html','<!doctype html><title>Second artifact</title><h1>B</h1>','```',
        ].join('\n')
        tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
        tx.objectStore('sessions').put({...row,rootMessageId:'q',messages:[
          {id:'q',role:'user',content:'生成两个 HTML 示例',parentId:null,selectedChildId:'a',createdAt:now,files:[]},
          {id:'a',role:'assistant',parentId:'q',createdAt:now,status:'done',model:'deepseek-flash',prefix:false,blocks:[{type:'text',text:content}]},
        ]})
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
        db.close()
      })
      await page.reload()
      await page.locator('[data-glass-tab=history]').click()
      await page.locator('[data-session-id="rotation-fixture"]').click()
      const panel=page.locator('#conversation-details')
      const tree=panel.getByRole('tab',{name:'分支图',exact:true})
      const preview=panel.getByRole('tab',{name:'代码预览',exact:true})
      const content=panel.getByTestId('code-preview-content')
      const fullscreen=page.locator('[data-details-placement="fullscreen"]:visible')
      const split=page.locator('[data-details-placement="split"]:visible')
      const previewCards=page.locator('[data-testid="code-artifact"][data-kind="html"]')
      await previewCards.first().getByRole('button',{name:'预览',exact:true}).click()
      await fullscreen.waitFor()
      await content.waitFor()
      await page.waitForFunction(()=>window.previewWire.some(x=>x.op==='codePreviewShow'))
      const nativeRect=await page.evaluate(()=>window.previewWire.find(x=>x.op==='codePreviewShow'))
      assert.match(nativeRect.html,/First artifact/)
      assert(nativeRect.x<=1 && nativeRect.y>=60 && nativeRect.width>=device.width-1,
        'the HTML preview fills the full width instead of reserving a grip column')
      assert(nativeRect.grip && nativeRect.grip.x<2 && nativeRect.grip.width<=24 &&
        nativeRect.grip.y>nativeRect.y,'native grip lies over the preview within its full-width bounds')
      assert.equal(await preview.getAttribute('aria-selected'),'true')
      assert.equal(await tree.count(),1)
      assert.equal((await panel.boundingBox()).width,device.width)
      const fullY=await tree.boundingBox()
      const chatHeader=await page.locator('button[aria-label="新建分支"]').boundingBox()
      assert(Math.abs(fullY.y+fullY.height/2-(chatHeader.y+chatHeader.height/2))<=2,JSON.stringify({fullY,chatHeader}))
      await content.getByRole('button',{name:'源码',exact:true}).click()
      await page.getByTestId('code-preview-source').waitFor()
      assert.match(await page.getByTestId('code-preview-source').textContent(),/First artifact/)
      await content.evaluate(node=>node.dataset.rotationProbe='same-instance')
      const cdp=await page.context().newCDPSession(page)
      const swipe=async(x,y,dx,dy)=>{
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:5}]})
        const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())))
        for(const part of [.2,.4,.7,1]){
          await frame()
          await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*part,y:y+dy*part,id:5}]})
        }
        await frame()
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }
      const source=await page.getByTestId('code-preview-source').boundingBox()
      await swipe(Math.round(source.x+30),Math.round(source.y+30),95,0)
      assert(await fullscreen.isVisible(),'interior swipe must not close the pane')
      await page.setViewportSize({width:device.height,height:device.width})
      await fullscreen.waitFor()
      assert.equal(await split.count(),0)
      assert.equal(await preview.getAttribute('aria-selected'),'true')
      assert.equal(await content.getAttribute('data-rotation-probe'),'same-instance')
      const paneRect=await fullscreen.boundingBox()
      assert.equal(paneRect.width,device.height)
      assert(paneRect.y+paneRect.height<=(await page.locator('.glass-dock').boundingBox()).y+.5)
      await page.setViewportSize({width:device.width,height:device.height})
      await page.locator('[data-glass-tab=chat]').click()
      await fullscreen.waitFor({state:'hidden'})
      assert.equal(await page.getByTestId('code-preview-source').count(),1,'retained while full pane is closed')
      // A touch device reopens the portrait pane with the edge gesture. The
      // keyboard/mouse fallback is intentionally not interactive on touch.
      await swipe(device.width-3,Math.round(device.height*.47),-105,4)
      await fullscreen.waitFor()
      assert.equal(await content.getAttribute('data-rotation-probe'),'same-instance')
      assert.match(await page.getByTestId('code-preview-source').textContent(),/First artifact/)
      await tree.click()
      await panel.locator('[data-branch-node]').first().waitFor()
      await preview.click()
      assert.equal(await content.getAttribute('data-rotation-probe'),'same-instance')
      const grip=await page.locator('[data-right-pane-grip]').boundingBox()
      assert(source.x<=1 && grip.x<source.x+source.width && grip.x+grip.width>source.x)
      await page.locator('[data-right-pane-grip]').evaluate(el=>{
        for(const [phase,x] of [['begin',0],['move',36]])el.dispatchEvent(new CustomEvent('shuheng-preview-grip',{detail:{phase,x,y:0}}))
      })
      await page.waitForFunction(()=>document.getElementById('conversation-details').getBoundingClientRect().x>25)
      await page.locator('[data-right-pane-grip]').evaluate(el=>
        el.dispatchEvent(new CustomEvent('shuheng-preview-grip',{detail:{phase:'cancel',x:36,y:0}})))
      await page.waitForFunction(()=>document.getElementById('conversation-details').getBoundingClientRect().x<2)
      const gripX=Math.round(grip.x+grip.width/2),gripY=Math.round(grip.y+grip.height/2)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:gripX,y:gripY,id:5}]})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:gripX+40,y:gripY+2,id:5}]})
      await page.waitForFunction(()=>document.getElementById('conversation-details').getBoundingClientRect().x>25)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})
      await page.waitForFunction(()=>document.getElementById('conversation-details').getBoundingClientRect().x<2)
      await swipe(gripX,gripY,80,3)
      await fullscreen.waitFor({state:'hidden'})
      await previewCards.nth(1).getByRole('button',{name:'预览',exact:true}).click()
      await fullscreen.waitFor()
      assert.equal(await panel.getByRole('tab').count(),2)
      await content.getByRole('button',{name:'源码',exact:true}).click()
      assert.match(await page.getByTestId('code-preview-source').textContent(),/Second artifact/)
      await panel.getByRole('button',{name:'关闭预览标签',exact:true}).click()
      assert.equal(await preview.count(),0)
      assert.equal(await tree.getAttribute('aria-selected'),'true')
      await panel.getByRole('button',{name:'关闭右侧面板',exact:true}).click()
      await panel.waitFor({state:'hidden'})
      assert.deepEqual(errors,[])
      await page.close()
      console.log('PASS',device.id,'fullscreen rotation and dock clearance, same preview instance and mode, isolated grip, accessible close and replaceable tab')
    }
  } finally { await browser.close(); server.close() }
})().catch(error=>{console.error(error);process.exit(1)})
