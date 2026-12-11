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
    const page = await browser.newPage({viewport:{width:390,height:844},locale:'zh-CN',isMobile:true,hasTouch:true})
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
    await page.addInitScript(() => {
      window.webkit = {messageHandlers:{seekDeck:{postMessage: async msg => msg.op==='status'
        ? {ready:true,mode:'custom',format:'completions',model:'fixture',epoch:'test'}
        : {status:'denied'}}}}
    })
    await page.goto(url)
    await page.evaluate(async () => {
      const db = await new Promise((resolve,reject) => {
        const request = indexedDB.open('chat-demo',11)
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
      for(const [offset,title] of ['Alpha','Beta','Gamma'].entries()) {
        const entry={id:title,title,createdAt:Date.now()-offset,updatedAt:Date.now()-offset}
        tx.objectStore('sessions').put({...entry,messages:[]})
        tx.objectStore('sessionSummaries').put({...entry,fileIds:[]})
      }
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
      db.close()
    })
    const open = async () => {
      await page.getByRole('button',{name:'打开边栏'}).click()
      await page.locator('[data-session-id="Alpha"]').waitFor()
    }
    const list = async () => page.locator('[data-session-id]').evaluateAll(rows => rows.map(row => row.dataset.sessionId))
    await page.reload()
    await open()
    assert.deepEqual(await list(),['Alpha','Beta','Gamma'])
    await page.locator('[data-session-id="Beta"]').getByRole('button',{name:'更多',exact:true}).click()
    await page.getByRole('menuitem',{name:'置顶对话'}).click()
    await page.getByText('置顶',{exact:true}).waitFor()
    assert.deepEqual(await list(),['Beta','Alpha','Gamma'])
    await page.reload()
    await open()
    assert.deepEqual(await list(),['Beta','Alpha','Gamma'])
    const cdp = await page.context().newCDPSession(page)
    const bounds = await page.locator('[data-session-id="Alpha"]').boundingBox()
    const touches = y => [{x:bounds.x+32,y,id:0},{x:bounds.x+75,y,id:1}]
    const startY=Math.round(bounds.y+bounds.height/2)
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touches(startY)})
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:touches(startY+bounds.height)})
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await page.getByText('已选: 2',{exact:true}).waitFor()
    for(const name of ['Alpha','Gamma']) assert(await page.getByRole('checkbox',{name}).isChecked())
    assert(!(await page.getByRole('checkbox',{name:'Beta'}).isChecked()))
    await page.getByRole('button',{name:'置顶',exact:true}).click()
    assert.deepEqual(await list(),['Alpha','Gamma','Beta'])
    await page.getByRole('button',{name:'选择对话'}).click()
    await page.getByRole('checkbox',{name:'Alpha'}).check()
    await page.getByRole('checkbox',{name:'Gamma'}).check()
    await page.getByRole('button',{name:'取消置顶'}).click()
    assert.deepEqual(await list(),['Beta','Alpha','Gamma'])
    await page.getByRole('button',{name:'选择对话'}).click()
    for(const name of ['Alpha','Gamma']) await page.getByRole('checkbox',{name}).check()
    await page.getByRole('button',{name:'删除',exact:true}).click()
    const confirm=page.getByRole('dialog')
    await confirm.getByRole('button',{name:'取消',exact:true}).click()
    assert.equal(await page.getByRole('checkbox',{checked:true}).count(),2)
    await page.getByRole('button',{name:'删除',exact:true}).click()
    await confirm.getByRole('button',{name:'删除',exact:true}).click()
    await page.locator('[data-session-id="Alpha"]').waitFor({state:'detached'})
    await page.locator('[data-session-id="Gamma"]').waitFor({state:'detached'})
    assert.deepEqual(await list(),['Beta'])
    await page.reload()
    await page.getByRole('button',{name:'打开边栏'}).click()
    await page.locator('[data-session-id="Beta"]').waitFor()
    assert.deepEqual(await list(),['Beta'])
    assert.deepEqual(errors,[])
    console.log('PASS single pin, persisted order, two-finger sweep, batch pin/unpin, deletion confirmation and deletion persistence')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
