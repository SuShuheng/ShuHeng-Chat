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
    for (const mobile of [true,false]) {
      const page = await browser.newPage({viewport:mobile ? {width:390,height:844}:{width:1080,height:760},
        locale:'zh-CN',isMobile:mobile,hasTouch:mobile})
      const errors=[]
      page.on('pageerror', e=>errors.push(e.message))
      await page.route('**/*', route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
      await page.addInitScript(() => {
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>msg.op==='status'
          ? {ready:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'mock',officialKeyReady:true}
          : {status:'denied'}}}}
      })
      await page.goto(url)
      await page.evaluate(async () => {
        const db = await new Promise((resolve,reject)=>{
          const request=indexedDB.open('chat-demo',12)
          request.onupgradeneeded=()=>{
            for(const collection of ['sessions','files','sessionsStaging','filesStaging','sessionSummaries']) {
              if(!request.result.objectStoreNames.contains(collection)){
                const store=request.result.createObjectStore(collection,{keyPath:'id'})
                if(collection==='sessionSummaries')store.createIndex('fileIds','fileIds',{multiEntry:true})
              }
            }
          }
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
        if (mobile && !await row('parent').isVisible()) await page.getByRole('button',{name:'打开边栏'}).click()
        await row('parent').waitFor()
      }
      await page.reload()
      await open()
      await row('parent').getByRole('button',{name:'主线对话',exact:true}).click()
      const branchButton=page.getByRole('button',{name:'新建分支',exact:true})
      const graph=page.locator('#open-conversation-tree')
      await branchButton.waitFor()
      assert.equal(await graph.count(),1)
      assert.equal(await page.locator('#conversation-details-toggle').count(),0,'no visible legacy tree button')
      assert.equal(await graph.getAttribute('aria-expanded'),'false')
      assert.equal(await branchButton.evaluate(el=>Boolean(el.closest('[role=dialog]'))),false)
      const box=await branchButton.boundingBox()
      assert(box && box.x > (mobile ? 200 : 850) && box.y < 100)
      await branchButton.evaluate(el=>{el.click();el.click()})
      await page.getByRole('main').getByText('主线对话 · 分支',{exact:true}).waitFor()
      await page.getByText('已保存的源会话回答',{exact:true}).waitFor()
      assert.equal(await graph.getAttribute('aria-expanded'),'false')
      await open()
      const active=page.locator('[data-session-id] button[aria-current=page]')
      assert.equal(await active.innerText(),'主线对话 · 分支')
      assert.equal(await active.evaluate(el=>el.closest('[data-session-id]').dataset.parentSessionId),'parent')
      const newIds=(await list()).filter(([id])=>!['parent','child-a','child-b','grandchild','other'].includes(id))
      assert.equal(newIds.length,1)
      assert.deepEqual(errors,[])
      console.log('PASS conversation-header branch action, separate graph, inherited context and duplicate guard: '+(mobile?'iPhone':'iPad'))
      await page.close()
    }
  } finally {if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
