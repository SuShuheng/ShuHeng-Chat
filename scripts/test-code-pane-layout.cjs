const { waitForChatDatabase } = require('./mock-chat-db.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath, out] = process.argv.slice(2)
const root = path.resolve(assets)
const layout=fs.readFileSync(path.join(root,'preview-fit.txt'),'utf8')
const weather="<title>武汉 · 未来七天</title>\n<style>\nhtml{font:15px/1.5 system-ui;color:white;background:#112033}\nbody{background:linear-gradient(150deg,#233950,#375b7a 45%,#1b3249);padding:23px;box-sizing:border-box}\nheader,footer,section{display:flex;align-items:center;justify-content:space-between}\nheader{font-size:17px;font-weight:600;letter-spacing:.08em}\nheader b{color:#93e4bc}\nsmall,footer{font-size:12px;letter-spacing:.04em;color:#c3d5e7}\nmain{display:flex;flex-direction:column;justify-content:space-between;min-height:calc(100vh - 46px);gap:25px}\narticle{padding:14px 0}\nh1,h2,p{margin:0}\nh1{font-size:clamp(52px,14vw,112px);font-weight:300;letter-spacing:-.04em;line-height:1.12}\nh2{font-size:18px;font-weight:550}\nsvg{width:112px;filter:drop-shadow(0 12px 22px #061d3e40)}\nol{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;padding:0;margin:20px 0}\nli{list-style:none;font-size:clamp(11px,2.8vw,14px);padding:12px 0;text-align:center;line-height:2.1;border-radius:16px;background:#f4f8ff10}\nli:first-child{background:#d7ecff2b;box-shadow:inset 0 0 0 1px #e6f2ff66}\nli i{display:block;color:#c3d5e7;font-style:normal}\nhr{border:0;height:3px;border-radius:8px;background:linear-gradient(90deg,#91c7fb 14%,#ffffff21 14%);margin:15px 0}\n</style>\n<main>\n<header><span><b>•</b> 武汉 · 洪山区</span><small>12 月 13 日</small></header>\n<article>\n<small>今日天气</small>\n<section><h1>8°</h1><svg viewBox=\"0 0 120 80\" fill=\"#deedff\"><circle cx=\"74\" cy=\"27\" r=\"22\" fill=\"#f8d794\"/><path d=\"M23 72a17 17 0 1 1 0-34a26 26 0 0 1 51-2a19 19 0 1 1 4 36z\"/></svg></section>\n<h2>多云，午后转晴</h2><small>北风 2 级　相对湿度 64%</small></article>\n<div><h2>未来七天</h2><ol><li>今天<br>10°<i>4°</i></li><li>周一<br>12°<i>6°</i></li><li>周二<br>11°<i>5°</i></li><li>周三<br>8°<i>3°</i></li><li>周四<br>7°<i>1°</i></li><li>周五<br>10°<i>3°</i></li><li>周六<br>12°<i>4°</i></li></ol><hr>\n<footer><span>示例数据 · 仅用于预览</span><span>1 / 7</span></footer></div>\n</main>"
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
    // Browser UI has a strict frame-src policy. Exercise the on-device
    // layout script independently inside a fresh offline opaque sandbox.
    const probe=await browser.newPage({viewport:{width:390,height:690}})
    await probe.route('**/*',r=>r.abort())
    await probe.setContent('<body style="margin:0"><iframe sandbox="allow-scripts" style="width:100%;height:100%;border:0"></iframe></body>')
    await probe.locator('iframe').evaluate((frame,layout)=>{
      frame.srcdoc='<!doctype html>'+layout+'<main style="width:840px;height:6000px">Fixture</main>'
    },layout)
    const testSurface=probe.frameLocator('iframe').locator('main')
    await testSurface.waitFor()
    const checkFit=async width=>{
      await probe.setViewportSize({width,height:690})
      await testSurface.evaluate(el=>new Promise((resolve,reject)=>{
        const end=performance.now()+2400
        const check=()=>{
          const rect=el.getBoundingClientRect()
          if(Math.abs(rect.width-innerWidth)<2 && document.documentElement.scrollHeight>innerHeight)return resolve()
          if(performance.now()>end)reject(new Error('fit width '+rect.width+' viewport '+innerWidth))
          else requestAnimationFrame(check)
        }
        check()
      }))
    }
    for(const w of [390,1024,390])await checkFit(w)
    await testSurface.evaluate(el=>el.style.width='1250px')
    await checkFit(390)
    await testSurface.evaluate(el=>el.style.width='320px')
    await checkFit(1024)
    await testSurface.evaluate(el=>el.style.height='180px')
    await testSurface.evaluate(el=>new Promise((resolve,reject)=>{
      const end=performance.now()+2400
      const check=()=>{
        const width=el.getBoundingClientRect().width
        const height=document.documentElement.scrollHeight
        if(Math.abs(width-innerWidth)<2 && Math.abs(height-innerHeight)<2)return resolve()
        if(performance.now()>end)reject(new Error('Short artwork left blank scrolling space: '+height+' vs '+innerHeight))
        else requestAnimationFrame(check)
      }
      check()
    }))
    await probe.close()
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
      await page.addInitScript(layout=>{
        if(self!==top)return
        Object.defineProperty(navigator,'maxTouchPoints',{value:5})
        localStorage.setItem('chat-demo:code-auto-open-html','false')
        window.previewWire=[]
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>{
          if(msg.op==='status') return{ready:true,officialKeyReady:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'test'}
          if(msg.op.startsWith('codePreview')){
            window.previewWire.push(msg)
            if(msg.op==='codePreviewMove' && window.dropNativeSurface){
              window.dropNativeSurface=false
              document.querySelector('[data-native-facsimile]')?.remove()
              return false
            }
            // Mirror the native child frame using this test's local fixture,
            // never a bridge or a same-origin permission in the frame.
            if(msg.op==='codePreviewShow'){
              const slot=document.querySelector('[data-testid=native-code-preview]')
              const frame=document.createElement('iframe')
              frame.sandbox=''
              frame.setAttribute('data-native-facsimile','')
              frame.style.cssText='position:absolute;inset:0;border:0;width:100%;height:100%'
              frame.srcdoc='<!doctype html>'+layout+msg.html
              slot.querySelector('iframe')?.remove()
              slot.style.position='relative'
              slot.appendChild(frame)
            }
            if(msg.op==='codePreviewHide')document.querySelector('[data-native-facsimile]')?.remove()
            return true
          }
          return {status:'denied'}
        }}}}
      },layout.split('<script>')[0])
      await page.goto(url)
      await waitForChatDatabase(page)
      await page.evaluate(async weather=>{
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
          '```html',weather,'```','',
          '```html','<title>Second artifact</title><main style="width:1120px;height:6000px">B</main>','```',
        ].join('\n')
        tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
        tx.objectStore('sessions').put({...row,rootMessageId:'q',messages:[
          {id:'q',role:'user',content:'生成两个 HTML 示例',parentId:null,selectedChildId:'a',createdAt:now,files:[]},
          {id:'a',role:'assistant',parentId:'q',createdAt:now,status:'done',model:'deepseek-flash',prefix:false,blocks:[{type:'text',text:content}]},
        ]})
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
        db.close()
      },weather)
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
      assert.match(nativeRect.html,/武汉 · 未来七天/)
      assert(nativeRect.x<=1 && nativeRect.y>=60 && nativeRect.width>=device.width-1,
        'the HTML preview fills the full width instead of reserving a grip column')
      assert.equal(nativeRect.gripLabel,'返回对话')
      assert(!('grip' in nativeRect),'native visibility must not depend on DOM geometry')
      assert.equal(await preview.getAttribute('aria-selected'),'true')
      assert.equal(await tree.count(),1)
      assert.equal((await panel.boundingBox()).width,device.width)
      const fullY=await tree.boundingBox()
      const chatHeader=await page.locator('button[aria-label="新建分支"]').boundingBox()
      assert(Math.abs(fullY.y+fullY.height/2-(chatHeader.y+chatHeader.height/2))<=2,JSON.stringify({fullY,chatHeader}))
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
      const expand=page.locator('[data-preview-expand]')
      const gripButton=page.locator('[data-right-pane-grip]')
      const dock=page.locator('.glass-dock')
      const latest=()=>page.evaluate(()=>window.previewWire.filter(msg=>msg.op==='codePreviewMove'||msg.op==='codePreviewShow').at(-1))
      const nativeFrame=page.frameLocator('[data-native-facsimile]')
      const fullSize=async(w,h)=>{
        await page.waitForFunction(([w,h])=>{
          const r=window.previewWire.filter(msg=>msg.op==='codePreviewMove'||msg.op==='codePreviewShow').at(-1)
          return r&&r.x===0&&r.y===0&&Math.abs(r.width-w)<1&&Math.abs(r.height-h)<1
        },[w,h])
        assert.equal(await dock.count(),0)
        assert.equal(await panel.locator('header:visible').count(),0)
        assert.equal(await gripButton.getAttribute('aria-label'),'退出全屏')
        assert.equal((await latest()).gripLabel,'退出全屏')
        const rect=await page.locator('[data-native-facsimile]').boundingBox()
        assert(Math.abs(rect.width-w)<1&&Math.abs(rect.height-h)<1,JSON.stringify(rect))
      }
      const shot=async name=>{
        if(!out)return
        await page.waitForTimeout(240)
        await page.screenshot({path:path.join(out,device.id.replace(/ .*/,'').toLowerCase()+'-preview-'+name+'.png')})
      }
      const restore=async()=>{
        await dock.waitFor()
        await expand.waitFor()
        await page.waitForFunction(()=>{
          const r=window.previewWire.filter(msg=>msg.op==='codePreviewMove'||msg.op==='codePreviewShow').at(-1)
          return r?.y>60&&r?.gripLabel==='返回对话'
        })
        assert.equal(await preview.getAttribute('aria-selected'),'true')
      }
      const back=()=>page.evaluate(()=>!document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true})))
      await nativeFrame.locator('main').waitFor()
      if(device.id==='iPad mini'){
        const history=page.locator('[data-glass-tab=history]')
        const overlay=page.locator('[data-tablet-history]')
        const mark=await page.evaluate(()=>window.previewWire.length)
        await history.click()
        await overlay.waitFor()
        await page.waitForFunction(mark=>window.previewWire.slice(mark).some(m=>m.op==='codePreviewHide'),mark)
        assert.equal(await page.locator('[data-native-facsimile]').count(),0)
        assert.equal(await preview.getAttribute('aria-selected'),'true')
        assert.equal(await page.locator('[data-pane-frame]').getAttribute('data-page'),'tree')
        await history.click()
        await overlay.waitFor({state:'detached'})
        await nativeFrame.locator('main').waitFor()
        assert.deepEqual(await page.evaluate(mark=>window.previewWire.slice(mark).filter(m=>
          m.op==='codePreviewHide'||m.op==='codePreviewShow'||m.op==='codePreviewReset').map(m=>[m.op,m.id]),mark),
          [['codePreviewHide',undefined],['codePreviewShow',nativeRect.id]])
      }
      const showsBeforeExpand=await page.evaluate(()=>window.previewWire.filter(m=>m.op==='codePreviewShow').length)
      assert.equal(await content.getByRole('button',{name:'分享'}).count(),0)
      await shot('pane')
      await expand.click()
      await fullSize(device.width,device.height)
      await shot('full')
      const keyboardY=await page.locator('[data-right-pane-grip]').boundingBox()
      await page.setViewportSize({width:device.height,height:device.width})
      await fullSize(device.height,device.width)
      await shot('landscape')
      await page.setViewportSize({width:device.width,height:device.height})
      await fullSize(device.width,device.height)
      assert.equal(await page.evaluate(()=>window.previewWire.filter(m=>m.op==='codePreviewShow').length),showsBeforeExpand,'full screen must not reload the document')
      await page.evaluate(()=>{const d=document.createElement('dialog');d.id='test-dialog';document.body.appendChild(d)})
      await page.waitForTimeout(50)
      await page.evaluate(()=>document.querySelector('#test-dialog').showModal())
      await page.waitForFunction(()=>window.previewWire.at(-1).op==='codePreviewHide')
      await page.evaluate(()=>document.querySelector('#test-dialog').close())
      await page.waitForFunction(()=>window.previewWire.at(-1).op==='codePreviewShow')
      await page.evaluate(()=>{
        document.querySelector('#test-dialog').remove()
        window.dropNativeSurface=true
      })
      await page.keyboard.press('Escape')
      await page.waitForFunction(()=>window.previewWire.at(-1).op==='codePreviewShow'&&window.previewWire.at(-1).gripLabel==='返回对话')
      await nativeFrame.locator('main').waitFor()
      await restore()
      await expand.click()
      await fullSize(device.width,device.height)
      await gripButton.click()
      await restore()
      await expand.click()
      await fullSize(device.width,device.height)
      assert.equal(await back(),true)
      await restore()
      await expand.click()
      await fullSize(device.width,device.height)
      await swipe(6,Math.round(keyboardY.y+keyboardY.height/2),90,3)
      await restore()
      await swipe(6,Math.round((await gripButton.boundingBox()).y+40),90,3)
      await fullscreen.waitFor({state:'hidden'})
      await page.locator('[data-glass-tab=tree]').click()
      await preview.click()
      await restore()
      await expand.click()
      await fullSize(device.width,device.height)
      for(const zoom of [.7,1.2,1]){
        await page.evaluate(z=>document.querySelector('.glass-app').style.setProperty('--app-page-zoom',z),zoom)
        await page.waitForTimeout(120)
        await fullSize(device.width,device.height)
        assert(!('grip' in await latest()),'native handle cannot be rejected due to zoom or clipped coordinates')
      }
      assert.equal(await back(),true)
      await restore()
      assert.equal(await back(),true)
      await fullscreen.waitFor({state:'hidden'})
      await page.locator('[data-glass-tab=tree]').click()
      await preview.click()
      await restore()
      await content.getByRole('button',{name:'源码',exact:true}).click()
      await page.getByTestId('code-preview-source').waitFor()
      assert.match(await page.getByTestId('code-preview-source').textContent(),/武汉 · 未来七天/)
      await content.evaluate(node=>node.dataset.rotationProbe='same-instance')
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
      assert.match(await page.getByTestId('code-preview-source').textContent(),/武汉 · 未来七天/)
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
