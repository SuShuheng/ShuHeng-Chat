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
          const request=indexedDB.open('chat-demo',11)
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
        const tx=db.transaction(['sessions','sessionSummaries','files'],'readwrite')
        const rows=[['parent','主线对话'],['child-a','尝试第一种方案','parent'],['child-b','另一个分支','parent'],
          ['grandchild','继续细化方案','child-a'],['other','独立对话']]
        for(const [i,[id,title,parentSessionId]] of rows.entries()) {
          const branch=parentSessionId?{parentSessionId,fromMessageId:'answer',inheritedCount:2}:undefined
          const entry={id,title,createdAt:now-i*5000,updatedAt:now-i*5000,branch}
          const messages=[{id:'question',role:'user',content:'用于验证分支继承的提问',files:[],createdAt:now-30000},
            {id:'answer',role:'assistant',model:'deepseek-flash',status:'done',prefix:true,
              blocks:[{type:'text',text:'已保存的源会话回答'}],createdAt:now-29000}]
          tx.objectStore('sessions').put({...entry,messages})
          const fileIds = id === 'child-a' ? ['shared','branch-only'] : id === 'other' ? ['shared'] : []
          tx.objectStore('sessionSummaries').put({...entry,fileIds})
          for (const id of fileIds) tx.objectStore('files').put({id,blob:new Blob([id])})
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
      const menu = async id => {
        if(!mobile) await row(id).hover()
        await row(id).getByRole('button',{name:'更多',exact:true}).click()
      }
      await page.reload()
      await open()
      assert.deepEqual(await list(),[['parent',0],['child-a',1],['grandchild',2],['child-b',1],['other',0]])
      await menu('child-b')
      await page.getByRole('menuitem',{name:'置顶对话'}).click()
      assert.deepEqual(await list(),[['parent',0],['child-b',1],['child-a',1],['grandchild',2],['other',0]])
      await row('parent').getByRole('button',{name:'收起子会话: 主线对话'}).click()
      assert.deepEqual(await list(),[['parent',0],['other',0]])
      await page.reload()
      await open()
      assert.deepEqual(await list(),[['parent',0],['other',0]])
      await row('parent').getByRole('button',{name:'展开子会话: 主线对话'}).click()
      await menu('grandchild')
      await page.getByRole('menuitem',{name:'创建子会话'}).click()
      await page.getByText('已保存的源会话回答',{exact:true}).waitFor()
      await open()
      const after=await list()
      const created=after.find(([id])=>!['parent','child-a','child-b','grandchild','other'].includes(id))
      assert.equal(created?.[1],3)
      assert.equal(await row(created[0]).getAttribute('data-parent-session-id'),'grandchild')
      await menu(created[0])
      await page.getByRole('menuitem',{name:'重命名'}).click()
      const rename=page.getByRole('textbox',{name:'重命名'})
      await rename.fill('新建三层示例')
      await rename.press('Enter')
      assert.equal(await row(created[0]).getByRole('button',{name:'新建三层示例'}).count(),1)
      if(process.argv[4]) await page.screenshot({path:path.join(process.argv[4],'ShuHengChat-BranchTree-'+(mobile?'iPhone':'iPad')+'.png')})
      await menu('child-b')
      await page.getByRole('menuitem',{name:'删除'}).click()
      let dialog=page.getByRole('dialog',{name:'删除分支会话'})
      assert.match(await dialog.innerText(),/只删除/)
      await dialog.getByRole('button',{name:'删除',exact:true}).click()
      await row('child-b').waitFor({state:'detached'})
      assert.equal(await row('child-a').count(),1)
      await menu('child-a')
      await page.getByRole('menuitem',{name:'删除'}).click()
      dialog=page.getByRole('dialog',{name:'删除整个分支？'})
      assert.match(await dialog.innerText(),/所有子分支.*共 3 个会话/)
      await dialog.getByRole('button',{name:'取消'}).click()
      assert.equal(await row(created[0]).count(),1)
      // Select a parent and its child together: the recursive closure must deduplicate both.
      await page.getByRole('button',{name:'选择对话',exact:true}).click()
      await row('child-a').getByRole('checkbox').click()
      await row('grandchild').getByRole('checkbox').click()
      await page.getByRole('button',{name:'删除',exact:true}).click()
      dialog=page.getByRole('dialog',{name:'删除选中的对话'})
      assert.match(await dialog.innerText(),/共 3 个会话/)
      await dialog.getByRole('button',{name:'全部删除'}).click()
      await page.getByRole('main').getByText('主线对话',{exact:true}).waitFor()
      await open()
      assert.deepEqual(await list(),[['parent',0],['other',0]])
      const disk=await page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{
          const r=indexedDB.open('chat-demo',11)
          r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
        })
        const tx=db.transaction(['sessions','sessionSummaries','files'],'readonly')
        const result=await Promise.all(['sessions','sessionSummaries','files'].map(name=>new Promise((resolve,reject)=>{
          const r=tx.objectStore(name).getAllKeys()
          r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
        })))
        db.close()
        return result
      })
      assert.deepEqual(disk,[['other','parent'],['other','parent'],['shared']])
      await menu('parent')
      await page.getByRole('menuitem',{name:'删除'}).click()
      await page.getByRole('dialog',{name:'永久删除对话'}).getByRole('button',{name:'删除',exact:true}).click()
      await row('parent').waitFor({state:'detached'})
      if (mobile) await page.getByRole('button',{name:'打开边栏'}).click()
      await row('other').waitFor()
      assert.deepEqual(await list(),[['other',0]])
      assert.deepEqual(errors,[])
      console.log('PASS leaf-only deletion, cancel and recursive bulk deletion, active fallback, sibling and shared-file safety: '+(mobile?'iPhone':'iPad'))
      await page.close()
    }
  } finally {if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
