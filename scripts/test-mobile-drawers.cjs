const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath, output] = process.argv.slice(2)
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
    const androidUa='Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/134.0 Mobile Safari/537.36'
    for(const [label,size,ua,ipad] of [
      ['iPhone',{width:390,height:844},iphone,false],
      ['iPhone-landscape',{width:844,height:390},iphone,false],
      ['iPad',{width:744,height:1133},desktopIPad,true],
      ['iPad-landscape',{width:1024,height:768},desktopIPad,true],
      ['Android',{width:393,height:852},androidUa,false],
      ['Mouse',{width:1024,height:768},undefined,true],
    ]){
      const mouse=label==='Mouse'
      const page=await browser.newPage({viewport:size,userAgent:ua,isMobile:!mouse,hasTouch:!mouse,locale:'zh-CN'})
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
          const request=indexedDB.open('chat-demo',12)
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
      const alternative=page.locator('#open-conversation-tree')
      const pointer=await page.context().newCDPSession(page)
      const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())))
      const swipe=async(x0,y0,x1,y1,{multi=false,cancel=false}={})=>{
        const points=(x,y)=>[{x,y,id:1},...(multi?[{x:x-7,y:y+20,id:2}]:[])]
        await pointer.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(x0,y0)})
        // Pace CDP input across frames. Back-to-back synthetic moves/cancels can
        // coalesce on busy hosts, unlike the real edge gesture this covers.
        for(const part of [.2,.4,.7,1]){
          await frame()
          await pointer.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(x0+part*(x1-x0),y0+part*(y1-y0))})
        }
        await frame()
        await pointer.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
        await frame()
      }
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
      await alternative.waitFor()
      assert.equal(await page.locator('#conversation-details-toggle').count(),0,'legacy header button removed')
      const close=right.getByRole('button',{name:'关闭右侧面板',exact:true})
      const alternativeBox=await alternative.boundingBox()
      if(mouse){
        assert(alternativeBox.width>=20 && alternativeBox.y>size.height/3 && alternativeBox.x>size.width-30,
          'fine-pointer fallback is an edge handle rather than a toolbar button')
        await alternative.click()
        await right.waitFor({timeout:2200})
        await close.click()
        await right.waitFor({state:'detached',timeout:2200})
        assert.deepEqual(errors,[])
        await page.close()
        continue
      }
      assert.equal(alternativeBox.width<=2,true,'alternative is not visible on touch-only layouts')
      const fromEdge = size.width-32
      const y = Math.floor(size.height/2)
      // Use synchronous DOM events for rejected gestures: Chrome CDP can
      // deliver a cancelled synthetic multitouch move into a later gesture.
      // Accepted swipes below still go through the browser's touch input.
      const reject = (x0, y0, moves, kind='touchend', multi=false) => page.evaluate(({x0,y0,moves,kind,multi})=>{
        const target=document.elementFromPoint(x0,y0)
        const add=(type, x, y, count=1)=>{
          const points=[new Touch({identifier:1,target,clientX:x,clientY:y})]
          if(count===2)points.push(new Touch({identifier:2,target,clientX:x-7,clientY:y+20}))
          target.dispatchEvent(new TouchEvent(type,{
            bubbles:true,cancelable:true,
            touches:type==='touchend'||type==='touchcancel'?[]:points,changedTouches:points
          }))
        }
        add('touchstart',x0,y0,multi?2:1)
        for(const [x,y] of moves)add('touchmove',x,y,multi?2:1)
        const [x,y]=moves.at(-1)??[x0,y0]
        add(kind,x,y,multi?2:1)
      },{x0,y0,moves,kind,multi})
      for (const negative of [
        [size.width-80,y,[[size.width-190,y]]],
        [fromEdge,y,[[fromEdge-34,y]]],
        [fromEdge,y,[[fromEdge-15,y+90]]],
        [fromEdge,y,[[fromEdge-95,y]],'touchend',true],
        [fromEdge,y,[[fromEdge-95,y]],'touchcancel'],
        [fromEdge,y,[[fromEdge-24,y],[fromEdge-30,y+64],[fromEdge-96,y]]],
        [fromEdge,y,[]],
      ]) {
        await reject(...negative)
        await frame()
        assert.equal(await right.count(),0,'rejected gesture leaves tree closed')
      }
      await page.evaluate(()=>{
        const dialog=document.createElement('div')
        dialog.id='right-swipe-dialog'
        dialog.setAttribute('role','dialog')
        dialog.setAttribute('aria-modal','true')
        dialog.style.cssText='position:fixed;inset:0;z-index:999999'
        document.body.append(dialog)
      })
      await reject(fromEdge,y,[[fromEdge-105,y]])
      await frame()
      assert.equal(await right.count(),0,'modal owns the interaction')
      await page.evaluate(()=>document.querySelector('#right-swipe-dialog').remove())
      await swipe(fromEdge,y,fromEdge-105,y+6)
      await right.waitFor({timeout:2200}).catch(error=>{throw new Error(label+': '+error.message,{cause:error})})
      assert.equal(await right.getByRole('tab',{name:'分支图',exact:true}).getAttribute('aria-selected'),'true')
      if(output && (label==='iPhone'||label==='iPad')){
        await right.locator('[data-branch-node]').first().waitFor()
        await page.screenshot({path:path.join(output,'ShuHengChat-'+label+'-right-edge.png')})
      }
      assert.equal(await right.getAttribute('data-fullscreen-details'),portrait?'true':null)
      assert.equal(await page.locator('[data-mobile-drawer-mask]').count(),0)
      if(portrait){
        const dims=await right.boundingBox()
        assert.equal(dims.width,size.width)
        const grip=await page.locator('[data-right-pane-grip]').boundingBox()
        assert(grip && grip.width<=25)
        const x=Math.round(grip.x+grip.width/2),y=Math.round(grip.y+grip.height/2)
        await pointer.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
        await pointer.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+85,y:y+2,id:1}]})
        await pointer.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }else{
        assert.equal(await page.locator('[data-layout-pane="right"]').count(),1)
        await close.tap()
      }
      await right.waitFor({state:'detached',timeout:2200})
      await alternative.press('Enter')
      await right.waitFor({timeout:2200}).catch(error=>{throw new Error(label+': '+error.message,{cause:error})})
      await page.keyboard.press('Escape')
      await right.waitFor({state:'detached',timeout:2200})
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS iPhone, iPad and Android right-edge gestures, orientation, cancellation, modal/touch guards, close and keyboard/mouse fallback')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
