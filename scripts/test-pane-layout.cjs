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
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true})
    const page = await browser.newPage({viewport:{width:1024,height:768},locale:'zh-CN',hasTouch:true,
      userAgent:'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
    await page.addInitScript(() => {
      window.webkit={messageHandlers:{seekDeck:{postMessage:async msg => msg.op==='status'
        ? {ready:true,officialKeyReady:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'test'}
        : {status:'denied'}}}}
    })
    await page.goto(url)
    await page.evaluate(async()=>{
      const db = await new Promise((resolve,reject)=>{
        const request=indexedDB.open('chat-demo',11)
        request.onupgradeneeded=()=>{
          for (const name of ['sessions','files','sessionsStaging','filesStaging','sessionSummaries']) {
            if (!request.result.objectStoreNames.contains(name)) {
              const store=request.result.createObjectStore(name,{keyPath:'id'})
              if (name==='sessionSummaries') store.createIndex('fileIds','fileIds',{multiEntry:true})
            }
          }
        }
        request.onsuccess=()=>resolve(request.result)
        request.onerror=()=>reject(request.error)
      })
      const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
      const now=Date.now()
      const row={id:'pane-fixture',title:'三栏布局测试',createdAt:now,updatedAt:now}
      tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
      tx.objectStore('sessions').put({...row,rootMessageId:'question',messages:[
        {id:'question',role:'user',content:'交互布局测试',parentId:null,selectedChildId:'answer',files:[],createdAt:now},
        {id:'answer',role:'assistant',parentId:'question',createdAt:now,status:'done',prefix:false,model:'deepseek-flash',
          blocks:[{type:'text',text:'这是一轮示例对话。'}]},
      ]})
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
      db.close()
    })
    await page.reload()
    const current=page.locator('[data-session-id="pane-fixture"]')
    await current.click()
    await page.getByRole('button',{name:'对话分支',exact:true}).click()
    await page.locator('[data-layout-pane="right"] [data-branch-node]').waitFor()
    const dims=()=>page.evaluate(()=>{
      const width=(name)=>document.querySelector('[data-layout-pane="'+name+'"]')?.getBoundingClientRect().width??0
      return {total:document.querySelector('[data-pane-frame]').clientWidth, left:width('left'), chat:width('chat'), right:width('right')}
    })
    const assertSafe=async()=>{
      const d=await dims()
      assert(d.chat>=d.total*0.5,d)
      assert(Math.abs(d.left+d.chat+d.right-d.total)<=1,d)
      assert(d.left>=100&&d.right>=100,d)
      return d
    }
    const initial=await assertSafe()
    const right=page.locator('[data-pane-divider="right"]')
    const left=page.locator('[data-pane-divider="left"]')
    const box=await right.boundingBox()
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
    await page.mouse.down()
    await page.mouse.move(box.x-170,box.y+box.height/2,{steps:6})
    await page.mouse.up()
    const rightMax=await assertSafe()
    assert(rightMax.right>initial.right)
    assert.equal(rightMax.left,initial.left)
    assert(Math.abs(rightMax.chat-rightMax.total/2)<=1)
    const leftBox=await left.boundingBox()
    const cdp=await page.context().newCDPSession(page)
    const x=leftBox.x+leftBox.width/2,y=leftBox.y+leftBox.height/2
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-60,y,id:1}]})
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    const afterTouch=await assertSafe()
    assert(afterTouch.left < rightMax.left)
    assert.equal(afterTouch.right,rightMax.right)
    assert(afterTouch.chat>rightMax.chat)
    await right.focus()
    await page.keyboard.press('End')
    const saved=await assertSafe()
    assert(saved.right>afterTouch.right)
    assert.equal(saved.left,afterTouch.left)
    await page.reload()
    await current.click()
    await right.waitFor()
    assert.deepEqual(await assertSafe(),saved)
    await page.setViewportSize({width:744,height:850})
    await page.waitForFunction(()=>document.querySelector('[data-pane-frame]').clientWidth===744)
    await right.waitFor({state:'detached'})
    assert.equal((await dims()).right,0,'landscape-to-portrait starts closed')
    await page.setViewportSize({width:610,height:780})
    await left.waitFor({state:'detached'})
    assert.equal(await right.count(),0)
    assert((await dims()).chat>=609)
    await page.setViewportSize({width:1180,height:820})
    await page.waitForFunction(()=>document.querySelector('[data-pane-frame]').clientWidth===1180)
    assert.equal((await dims()).right,0,'a closed portrait pane does not reopen on rotation')
    await page.getByRole('button',{name:'对话分支',exact:true}).click()
    await right.waitFor()
    await assertSafe()
    assert.deepEqual(errors,[])
    const out=process.argv[4]
    if(out) await page.screenshot({path:path.join(out,'ShuHengChat-resizable-iPad-preview.png')})
    console.log('PASS tablet 50% floor + mouse/touch/keyboard resizing, persisted widths, iPad mini, narrow fallback and restore')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(error=>{console.error(error);process.exitCode=1})
