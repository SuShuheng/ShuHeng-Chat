const { waitForChatDatabase } = require('./mock-chat-db.cjs')
const { chromium, webkit } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath, shots] = process.argv.slice(2)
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
    browser = process.env.TABLET_WEBKIT==='1' ? await webkit.launch({headless:true}) : await chromium.launch({executablePath,headless:true})
    if (shots) fs.mkdirSync(shots, {recursive:true})
    for (const [mobile, android] of [[true,false],[false,false],[true,true],[false,true]]) {
      // Synthetic Android Touch constructors are not exposed in Playwright WebKit.
      if (android && process.env.TABLET_WEBKIT==='1') continue
      const page = await browser.newPage({viewport:mobile ? {width:390,height:844}:{width:1080,height:760},
        locale:'zh-CN',isMobile:true,hasTouch:true, colorScheme:android?'dark':'light',
        userAgent:android ? 'Mozilla/5.0 (Linux; Android 15; '+(mobile?'Mobile':'Tablet')+') AppleWebKit/537.36' :
          'Mozilla/5.0 ('+(mobile?'iPhone':'iPad')+'; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15'})
      const errors=[]
      page.on('pageerror', e=>errors.push(e.message))
      await page.route('**/*', route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
      await page.addInitScript(({android, mobile}) => {
        if (android) {
          window.seekDeckAndroid = true
          window.seekDeckAndroidSmallestWidth = mobile ? 390 : 800
        }
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>msg.op==='status'
          ? {ready:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'mock',officialKeyReady:true}
          : {status:'denied'}}}}
      }, {android, mobile})
      await page.goto(url)
      await waitForChatDatabase(page)
      await page.evaluate(async () => {
        const db = await new Promise((resolve,reject)=>{
          const request=indexedDB.open('chat-demo')
          request.onupgradeneeded = () => request.transaction.abort()
          request.onsuccess=()=>resolve(request.result)
          request.onerror=()=>reject(request.error)
        })
        const now=Date.now()
        const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
        const rows=[['parent','主线对话'],['child-a','尝试第一种方案','parent'],['child-b','另一个分支','parent'],
          ['grandchild','继续细化方案','child-a'],['other','独立对话']]
        for(const [i,[id,title,parentSessionId]] of rows.entries()) {
          const branch=parentSessionId?{parentSessionId,fromMessageId:'answer',inheritedCount:2}:undefined
          const entry={id,title,createdAt:now-i*5000,updatedAt:now-i*5000,branch}
          const messages=[{id:'question',role:'user',content:'用于验证分支继承的提问',files:[],createdAt:now-30000},
            {id:'answer',role:'assistant',model:'deepseek-flash',status:'done',prefix:true,
              blocks:[{type:'text',text:'已保存的源会话回答'}],createdAt:now-29000}]
          tx.objectStore('sessions').put({...entry,messages})
          tx.objectStore('sessionSummaries').put({...entry,fileIds:[]})
        }
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
        db.close()
      })
      const list = () => page.locator('[data-session-id]').evaluateAll(rows=>rows.map(row=>[row.dataset.sessionId,Number(row.dataset.sessionDepth)]))
      const row = id => page.locator('[data-session-id='+JSON.stringify(id)+']')
      const open = async () => {
        if (!await row('parent').isVisible()) await page.locator('[data-glass-tab=history]').click()
        await row('parent').waitFor()
      }
      await page.reload()
      await open()
      await row('parent').getByRole('button',{name:'主线对话',exact:true}).click()
      const branchButton=page.locator('[data-layout-pane=chat]').getByRole('button',{name:android?'分支':'新建分支',exact:true})
      const graph=page.locator('#open-conversation-tree')
      const pane=page.locator('#conversation-details')
      const mode=android?(mobile?'Android-phone':'Android-tablet'):(mobile?'iPhone':'iPad')
      await branchButton.waitFor()
      const history=page.locator('[data-glass-tab=history]')
      const tablet=page.locator('[data-tablet-history]')
      const panel=tablet.locator('aside')
      const chat=page.locator('[data-layout-pane=chat]')
      if(!mobile) {
        const textarea=chat.locator('textarea').first()
        await textarea.fill('切换侧栏不能丢失草稿')
        const chatBounds=await chat.boundingBox()
        await history.click()
        await panel.waitFor()
        assert.equal(await history.getAttribute('aria-expanded'),'true')
        const dock=page.locator('.glass-dock')
        assert.ok(await dock.evaluate(el=>{
          const rail=el.querySelector('.glass-rail')
          const veil=getComputedStyle(rail,'::before')
          const dim=getComputedStyle(document.querySelector('[data-history-scrim]')).backgroundColor
          return veil.content!=='none' && veil.boxShadow.includes(dim) &&
            veil.pointerEvents==='none' && getComputedStyle(el).overflow==='clip' &&
            rail.contains(document.elementFromPoint(rail.getBoundingClientRect().left+22,rail.getBoundingClientRect().top+22))
        }),'the surrounding dock padding is dimmed, not the clickable rounded rail')
        assert.equal(await page.locator('[data-pane-frame]').getAttribute('data-page'),'chat')
        assert.deepEqual(await chat.boundingBox(),chatBounds,'opening history does not resize chat')
        assert.equal(await panel.evaluate(el=>el===document.activeElement),true)
        assert.equal(await panel.evaluate(el=>el.offsetWidth),320)
        assert.match(await panel.evaluate(el=>getComputedStyle(el).backdropFilter),/blur/)
        assert.equal(await panel.locator('[data-history-glass]').count(),1)
        assert.equal(await panel.locator('[role=separator]').count(),0)
        assert.equal(await textarea.evaluate(el=>!!el.closest('[inert]')),true)
        if(shots)await page.screenshot({path:path.join(shots,mode+'-history-landscape.png'),animations:'disabled'})
        await page.setViewportSize({width:760,height:1080})
        assert.equal(await panel.evaluate(el=>el.offsetWidth),320)
        if(shots)await page.screenshot({path:path.join(shots,mode+'-history-portrait.png'),animations:'disabled'})
        await tablet.locator('[data-history-scrim]').click({position:{x:550,y:110}})
        await panel.waitFor({state:'detached'})
        assert.equal(await dock.evaluate(el=>getComputedStyle(el.querySelector('.glass-rail'),'::before').content),'none')
        assert.equal(await textarea.inputValue(),'切换侧栏不能丢失草稿')
        await page.setViewportSize({width:1080,height:760})
        await page.locator('[data-glass-tab=tree]').click()
        const tree=page.locator('#conversation-details')
        await tree.waitFor()
        await history.click()
        await panel.waitFor()
        assert.equal(await tree.isVisible(),true,'opening history preserves the branch page')
        await history.click()
        await panel.waitFor({state:'detached'})
        assert.equal(await tree.isVisible(),true)
        await page.locator('[data-glass-tab=settings]').click()
        const settings=page.locator('[data-layout-pane=settings]')
        await settings.waitFor()
        const settingsBounds=await settings.boundingBox()
        await history.click()
        await panel.waitFor()
        assert.deepEqual(await settings.boundingBox(),settingsBounds,'settings remains under the overlay')
        if(android) assert.equal(await page.evaluate(()=>!document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true}))),true)
        else await page.keyboard.press('Escape')
        await panel.waitFor({state:'detached'})
        assert.equal(await settings.isVisible(),true)
        await history.click()
        await row('parent').getByRole('button',{name:'主线对话',exact:true}).click()
        await panel.waitFor({state:'detached'})
        assert.equal(await page.locator('[data-pane-frame]').getAttribute('data-page'),'chat')
        assert.equal(await textarea.inputValue(),'切换侧栏不能丢失草稿')
        await textarea.fill('')
      } else {
        await history.click()
        assert.equal(await tablet.count(),0)
        assert.equal(await page.locator('[data-pane-frame]').getAttribute('data-page'),'history')
        await page.locator('[data-glass-tab=chat]').click()
      }
      assert.equal(await graph.count(),android?0:1)
      assert.equal(await page.locator('#conversation-details-toggle').count(),0,'no visible legacy tree button')
      if (!android) assert.equal(await graph.getAttribute('aria-expanded'),'false')
      assert.equal(await branchButton.evaluate(el=>Boolean(el.closest('[role=dialog]'))),false)
      const box=await branchButton.boundingBox()
      assert(box && box.x > (mobile ? 200 : 850) && box.y < 100)
      if (android) {
        const menu=page.getByRole('menu',{name:'分支',exact:true})
        const view=menu.getByRole('menuitem',{name:'查看树状图'})
        const create=menu.getByRole('menuitem',{name:'新建分支'})
        // The app must not take the Android edge gesture, even when the OS lets it through.
        const cancelled=await page.evaluate(()=>{
          const el=document.querySelector('[data-layout-pane="chat"]')
          const start=innerWidth-3
          const t=x=>new Touch({identifier:91,target:el,clientX:x,clientY:210})
          el.dispatchEvent(new TouchEvent('touchstart',{touches:[t(start)],bubbles:true,cancelable:true}))
          el.dispatchEvent(new TouchEvent('touchmove',{touches:[t(start-90)],bubbles:true,cancelable:true}))
          const ended=el.dispatchEvent(new TouchEvent('touchend',{changedTouches:[t(start-90)],bubbles:true,cancelable:true}))
          return !ended
        })
        assert.equal(cancelled,false)
        assert.equal(await pane.count(),0)
        await branchButton.click()
        assert.equal(await branchButton.getAttribute('aria-expanded'),'true')
        assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['查看树状图','新建分支'])
        await view.focus()
        await page.keyboard.press('ArrowDown')
        assert.equal(await create.evaluate(el=>el===document.activeElement),true)
        await page.keyboard.press('Escape')
        await menu.waitFor({state:'hidden'})
        assert.equal(await branchButton.evaluate(el=>el===document.activeElement),true)
        await branchButton.click()
        const handled=await page.evaluate(()=>!document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true})))
        assert.equal(handled,true)
        await menu.waitFor({state:'hidden'})
        await branchButton.click()
        await page.getByRole('main').getByText('已保存的源会话回答').click({position:{x:3,y:3}})
        await menu.waitFor({state:'hidden'})
        await branchButton.click()
        if(shots)await page.screenshot({path:path.join(shots,mode+'-branch-menu.png'),animations:'disabled'})
        await view.click()
        await menu.waitFor({state:'hidden'})
        await pane.waitFor()
        assert.equal(await pane.getByRole('tab',{name:'分支图'}).getAttribute('aria-selected'),'true')
        if(shots)await page.screenshot({path:path.join(shots,mode+'-branch-tree.png'),animations:'disabled'})
        await pane.getByRole('button',{name:'关闭右侧面板'}).click()
        await pane.waitFor({state:'hidden'})
        await page.waitForFunction(()=>document.activeElement?.id==='conversation-branch-menu')
        await branchButton.click()
        await create.evaluate(el=>{el.click();el.click()})
      } else {
        await branchButton.evaluate(el=>{el.click();el.click()})
      }
      await page.getByRole('main').getByText('主线对话 · 分支',{exact:true}).waitFor()
      await page.getByText('已保存的源会话回答',{exact:true}).waitFor()
      if (!android) assert.equal(await graph.getAttribute('aria-expanded'),'false')
      if (shots && !android) await page.screenshot({path:path.join(shots,mode+'-branch-unchanged.png'),animations:'disabled'})
      await open()
      const active=page.locator('[data-session-id] button[aria-current=page]')
      assert.equal(await active.innerText(),'主线对话 · 分支')
      assert.equal(await active.evaluate(el=>el.closest('[data-session-id]').dataset.parentSessionId),'parent')
      const newIds=(await list()).filter(([id])=>!['parent','child-a','child-b','grandchild','other'].includes(id))
      assert.equal(newIds.length,1)
      assert.deepEqual(errors,[])
      console.log('PASS conversation-header branch action, separate graph, inherited context and duplicate guard: '+mode)
      await page.close()
    }
  } finally {if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
