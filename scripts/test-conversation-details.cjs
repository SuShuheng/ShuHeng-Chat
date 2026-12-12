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
  const output=process.argv[4]
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true})
    for (const bounds of [{width:390,height:844},{width:1180,height:820}]) {
      const wide = bounds.width >= 768
      const page = await browser.newPage({viewport:bounds,locale:'zh-CN',isMobile:!wide,hasTouch:true,colorScheme:wide?'dark':'light'})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
      await page.addInitScript(() => {
        window.webkit = {messageHandlers:{seekDeck:{postMessage: async m => {
          if (m.op==='status') return {ready:true,officialKeyReady:true,mode:'custom',format:'completions',model:'demo/assistant-xl',epoch:'test'}
          return {status:'denied'}
        }}}}
      })
      await page.goto(url)
      await page.evaluate(async () => {
        const db = await new Promise((resolve,reject) => {
          const request = indexedDB.open('chat-demo',12)
          request.onupgradeneeded = () => {
            for (const store of ['sessions','files','sessionsStaging','filesStaging','sessionSummaries']) {
              if (!request.result.objectStoreNames.contains(store)) {
                const value = request.result.createObjectStore(store,{keyPath:'id'})
                if (store==='sessionSummaries') value.createIndex('fileIds','fileIds',{multiEntry:true})
              }
            }
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        const tx = db.transaction(['sessions','sessionSummaries'],'readwrite')
        const now=Date.now()
        const question=(id,content,parentId,selectedChildId)=>({id,role:'user',content,files:[],createdAt:now,parentId,selectedChildId})
        const answer=(id,content,parentId,selectedChildId)=>({id,role:'assistant',blocks:[{type:'text',text:content}],createdAt:now,parentId,selectedChildId,status:'done',prefix:false,model:'demo/assistant-xl'})
        const q={...question('a-q','学习分支历史的示例',null,'a-r'),turnTitle:'分支历史示例'}
        const r=answer('a-r','主线回答。',q.id,'a-follow')
        const alt=answer('a-alt','另一个回答。',q.id)
        const branchQ=question('b-own','这条是分支独有的提问',r.id)
        const sessions=[
          {id:'a',title:'主线对话',rootMessageId:q.id,messages:[q,r,alt,question('a-follow','主线的后续问题',r.id)]},
          {id:'b',title:'展开的子分支',branch:{parentSessionId:'a',fromMessageId:r.id,inheritedCount:2},
           rootMessageId:q.id,messages:[q,{...r,selectedChildId:'b-own'},branchQ]},
          {id:'c',title:'再深入的子分支',branch:{parentSessionId:'b',fromMessageId:q.id,inheritedCount:1},
           rootMessageId:q.id,messages:[{...q,selectedChildId:undefined}]},
        ]
        for(const [i,session] of sessions.entries()){
          const row={...session,createdAt:now-i,updatedAt:now-i}
          tx.objectStore('sessions').put(row)
          const {id,title,createdAt,updatedAt,branch}=row
          tx.objectStore('sessionSummaries').put({id,title,createdAt,updatedAt,branch,fileIds:[]})
        }
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
        db.close()
      })
      await page.reload()
      if(!wide) await page.getByRole('button',{name:'打开边栏',exact:true}).click()
      await page.locator('[data-session-id="a"]').click()
      const toggle=page.locator('#open-conversation-tree')
      const panel=page.locator('#conversation-details')
      assert.equal(await panel.count(),0)
      await toggle.press('Enter')
      const paths=panel.locator('[data-branch-node]')
      const alternate=panel.locator('[data-branch-node][aria-label="分支历史示例"]').nth(1)
      const branchQuestion=panel.locator('[data-branch-node][aria-label*="这条是分支独有的提问"]')
      const grandchild=panel.locator('[data-branch-node][aria-label*="再深入的子分支"]')
      await grandchild.waitFor({timeout:12000})
      assert.equal(await panel.locator('[data-branch-node][aria-label*="回答"]').count(),0,'answer prose does not appear even in accessible labels')
      assert.equal(await paths.locator('foreignObject').count(),0)
      assert.equal(await paths.locator('[data-branch-title]').count(),await paths.count())
      assert(await paths.evaluateAll(nodes=>nodes.every(node=>{
        const box=node.querySelector('rect,path,polygon').getBBox(), text=node.querySelector('[data-branch-title]')
        return text.getAttribute('text-anchor')==='middle' && text.getAttribute('dominant-baseline')==='central' &&
          Math.abs(Number(text.getAttribute('x'))-box.x-box.width/2)<0.1 &&
          Math.abs(Number(text.getAttribute('y'))-box.y-box.height/2)<0.1
      })))
      assert.equal(await branchQuestion.count(),1,'branch-unique round is drawn once')
      assert.equal(await alternate.count(),1,'alternate recorded answer remains accessible')
      assert.equal(await panel.getByRole('heading').count(),0)
      assert.equal(await panel.getByRole('tab',{name:'分支图',exact:true}).count(),1)
      assert.equal(await panel.getByRole('tabpanel').locator('button').count(),0,'no controls inside the graph itself')
      const viewport=panel.getByLabel('对话分支图',{exact:true})
      const layer=viewport.locator('div:has(> svg)')
      const transform=() => layer.evaluate(node=>node.style.transform)
      const menu=panel.getByRole('menu')
      const box=await viewport.boundingBox()
      const point=async node=>{
        const b=await node.boundingBox()
        const x=b.x+b.width/2, y=b.y+b.height/2
        assert(x>=box.x && x<=box.x+box.width && y>=box.y && y<=box.y+box.height,'test node must be visible')
        return {x,y}
      }
      const {x,y}=await point(alternate)
      if(output) await page.screenshot({path:path.join(output,wide?'ShuHengChat-branch-canvas-iPad-preview.png':'ShuHengChat-branch-canvas-iPhone-preview.png')})
      await page.touchscreen.tap(x,y)
      await page.waitForTimeout(525)
      assert.equal(await menu.count(),0,'a tap must not show contextual actions')
      const before=await transform()
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+32,y+35,{steps:5})
      await page.waitForTimeout(530)
      await page.mouse.up()
      assert.notEqual(await transform(),before,'drag pans canvas')
      assert.equal(await menu.count(),0,'drag must cancel long press')
      const moved=await transform()
      await page.mouse.move(box.x+150,box.y+150)
      await page.mouse.wheel(0,-110)
      await page.waitForFunction(({selector,prev})=>document.querySelector(selector)?.style.transform!==prev,
        {selector:'#conversation-details div:has(>svg)',prev:moved})
      const cdp=await page.context().newCDPSession(page)
      const prePinch=await transform()
      const touches=delta=>[{id:0,x:box.x+110-delta,y:box.y+110},{id:1,x:box.x+160+delta,y:box.y+110}]
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touches(0)})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:touches(20)})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      assert.notEqual(await transform(),prePinch,'pinch must pan/zoom the graph')
      assert.equal(await menu.count(),0,'pinch must not show actions')
      await page.keyboard.press('Escape')
      await panel.waitFor({state:'detached',timeout:3000})
      await toggle.press('Enter')
      await alternate.waitFor({timeout:4000})
      const updated=await point(alternate)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:0,...updated}]})
      await menu.waitFor({timeout:2000})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['查看分支对话','从这里新建分支'])
      if(output && !wide) await page.screenshot({path:path.join(output,'ShuHengChat-branch-canvas-long-press-preview.png')})
      await page.keyboard.press('Escape')
      await menu.waitFor({state:'detached',timeout:2000})
      assert.equal(await panel.count(),1,'first Escape closes the menu, not the canvas')
      await page.mouse.move(updated.x,updated.y)
      await page.mouse.down()
      await menu.waitFor({timeout:2000})
      await page.mouse.up()
      await menu.getByRole('menuitem',{name:'查看分支对话'}).click()
      await page.locator('[data-conversation-message="a-alt"]').waitFor({timeout:4000})
      assert.equal(await page.locator('[data-conversation-message="a-r"]').count(),0)
      if(!wide) await toggle.press('Enter')
      await alternate.waitFor({timeout:4000})
      await alternate.focus()
      await page.keyboard.press('Shift+F10')
      await menu.getByRole('menuitem',{name:'从这里新建分支'}).click()
      if(!wide) await page.getByRole('button',{name:'打开边栏',exact:true}).click()
      await page.waitForFunction(()=>[...document.querySelectorAll('[data-session-id]')].some(el=>!['a','b','c'].includes(el.dataset.sessionId)))
      // Reopen the graph on an explicitly selected branch and delete by long-press menu.
      if(!wide) await page.locator('[data-mobile-drawer-mask="left"]').click({position:{x:page.viewportSize().width-4,y:400}})
      if(!await panel.isVisible()) await toggle.press('Enter')
      const ownedNodes=panel.locator('[data-branch-node]')
      await ownedNodes.first().waitFor()
      let found = false
      for (const node of await ownedNodes.all()) {
        await node.focus()
        await page.keyboard.press('Shift+F10')
        const remove=menu.getByRole('menuitem',{name:'删除分支会话'})
        if(await remove.count()) {
          await remove.click()
          const confirmation=page.getByRole('dialog',{name:'删除分支会话'})
          await confirmation.getByRole('button',{name:'取消'}).click()
          found=true
          break
        }
        await page.keyboard.press('Escape')
      }
      assert(found, 'branch graph exposes a delete action scoped to the owning branch')
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS pinned graph tab and clean canvas; tap ignored; mouse/touch long-press opens exactly two commands; drag, wheel and pinch; Escape/menu; historical navigation and fork')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
