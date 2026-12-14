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
const shots = process.argv[4]
async function seed() {
  const db = await new Promise((ok,fail) => {
    const req = indexedDB.open('chat-demo')
    req.onsuccess = () => ok(req.result)
    req.onerror = fail
  })
  const tx = db.transaction(['sessions','sessionSummaries'],'readwrite')
  // Intentionally interleaved dates. The active pre-release Agent lacks a mode in the index.
  for (const [index,[id,title,days,agentMode,parent]] of [
    ['travel','日本旅行行程规划',0],
    ['art','雨夜便利店 3D 场景',0,true],
    ['alt','街角灯光与雨滴动效',0,true,'art'],
    ['book','阅读笔记整理',0,'unknown'],
    ['film','流浪地球的配乐',1],
    ['data','模型用量可视化',1,true],
    ['coffee','咖啡豆的保存方法',5]
  ].entries()) {
    const time = new Date().setHours(12,30-index,0,0) - days * 86400000
    const meta = {id,title,updatedAt:time,createdAt:time,...(parent && {branch:{parentSessionId:parent}})}
    const session = {...meta,...(agentMode === true && {agentMode})}
    tx.objectStore('sessionSummaries').put({...meta,...(id!=='art' && agentMode && {agentMode}),fileIds:[]})
    tx.objectStore('sessions').put({...session,rootMessageId:id+'-q',messages:[
      {id:id+'-q',role:'user',content:title,parentId:null,createdAt:time,files:[],selectedChildId:id+'-a'},
      {id:id+'-a',role:'assistant',status:'done',model:'deepseek-flash',prefix:false,parentId:id+'-q',createdAt:time,
       blocks:[{type:'text',text:'雨夜的街角，便利店亮着暖色的灯。'}]}
    ]})
  }
  await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onerror=fail})
  db.close()
  localStorage.setItem('chat-demo:last-open-session','art')
  localStorage.setItem('chat-demo:agent-scope-v1',JSON.stringify({enabled:true}))
}

async function test(browser,url,tablet,theme,zoom) {
  const device = tablet ? 'iPad' : 'iPhone'
  const page = await browser.newPage({viewport:tablet ? {width:834,height:1194} : {width:390,height:844},
    userAgent:'Mozilla/5.0 ('+device+') AppleWebKit/605.1.15', locale:'zh-CN',isMobile:true,hasTouch:true,colorScheme:theme,deviceScaleFactor:zoom===100?2:1})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
  await page.addInitScript(({theme,zoom})=>{
    window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>msg.op==='status'
      ? {ready:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'mock',officialKeyReady:true}
      : {status:'denied'}}}}
    localStorage.setItem('chat-demo:theme-preference',theme)
    localStorage.setItem('chat-demo:page-zoom',String(zoom))
  },{theme,zoom})
  await page.goto(url)
  await waitForChatDatabase(page)
  await page.evaluate(seed)
  const open=async()=>{
    await page.reload()
    await waitForChatDatabase(page)
    await page.locator('[data-glass-tab=history]').click()
    await page.locator('[data-history-mode=agent]').waitFor()
    await page.waitForTimeout(280)
    assert.equal(await page.locator('#tablet-history-panel').isVisible(),tablet)
    assert.equal(await page.evaluate(()=>document.body.hasAttribute('data-ds-dark-theme')),theme==='dark')
    assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--app-page-zoom')),String(zoom/100))
  }
  const shot=async suffix=>{
    if(!shots||zoom!==100)return
    fs.mkdirSync(shots,{recursive:true})
    await page.waitForTimeout(300)
    await page.screenshot({path:path.join(shots,device+'-history-'+theme+'-'+suffix+'.png')})
  }
  const ids=()=>page.locator('[data-session-id]').evaluateAll(items=>items.map(item=>item.dataset.sessionId))
  const header=mode=>page.locator('[data-history-mode='+mode+'] > button')
  const agent=header('agent'), chat=header('simple')
  const work=['art','alt','data'], normal=['travel','book','film','coffee']
  await open()
  assert.deepEqual(await ids(),[...work,...normal])
  await page.locator('[data-session-id=art] [aria-current=page]').waitFor()
  assert.equal(await page.locator('[data-session-id=alt]').getAttribute('data-session-depth'),'1')
  assert.match(await agent.innerText(),/智能代理/)
  assert.match(await chat.innerText(),/聊天/)
  assert.equal(await page.locator('[data-history-mode]').evaluateAll(items=>items.every(el=>el.scrollWidth<=el.clientWidth+1)),true)
  await shot('expanded')
  await agent.press('Enter')
  assert.deepEqual(await ids(),normal)
  await shot('agent-folded')
  await chat.press('Space')
  assert.deepEqual(await ids(),[])
  await shot('both-folded')
  await open()
  assert.deepEqual(await ids(),[])
  await agent.click()
  assert.deepEqual(await ids(),work)
  await shot('chat-folded')
  await chat.click()
  await page.getByRole('button',{name:'选择对话'}).click()
  await page.getByRole('checkbox',{name:'日本旅行行程规划'}).check()
  await page.getByRole('checkbox',{name:'模型用量可视化'}).check()
  await agent.click()
  assert.match(await agent.innerText(),/已选 1/)
  await agent.click()
  assert.equal(await page.getByRole('checkbox',{checked:true}).count(),2)
  await page.getByRole('button',{name:'置顶',exact:true}).click()
  assert.deepEqual(await ids(),['data','art','alt',...normal])
  assert.equal(await page.getByText('置顶',{exact:true}).count(),2)
  await open()
  assert.deepEqual(await ids(),['data','art','alt',...normal])
  assert.equal(await page.evaluate(async()=>{
    const db=await new Promise(ok=>{const req=indexedDB.open('chat-demo');req.onsuccess=()=>ok(req.result)})
    const tx=db.transaction(['sessionSummaries'],'readonly')
    const row=await new Promise(ok=>{const req=tx.objectStore('sessionSummaries').get('art');req.onsuccess=()=>ok(req.result)})
    db.close()
    return row.agentMode
  }),true)
  if (zoom===100 && theme==='light') {
    // Both groups are longer than the viewport. A sticky disclosure must remain
    // reachable after collapsing in the middle of the first group.
    await page.evaluate(async()=>{
      const db=await new Promise(ok=>{const req=indexedDB.open('chat-demo');req.onsuccess=()=>ok(req.result)})
      const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
      for(let i=0;i<120;i++){
        const row={id:'old'+i,title:'归档 '+i,createdAt:i+1,updatedAt:i+1,...(i%2 && {agentMode:true})}
        tx.objectStore('sessions').put({...row,messages:[]})
        tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
      }
      await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onerror=fail})
      db.close()
    })
    await open()
    await agent.evaluate(button=>{button.parentElement.parentElement.scrollTop=860})
    await page.waitForTimeout(80)
    assert(await agent.evaluate(button=>button.getBoundingClientRect().top>=0))
    await agent.click()
    assert(await agent.evaluate(button=>button.getBoundingClientRect().top>=0))
    await page.locator('[data-session-id=old0]').scrollIntoViewIfNeeded()
    assert.equal((await ids()).length,64)
    await chat.click()
    assert.deepEqual(await ids(),[])
  }
  assert.deepEqual(errors,[])
  console.log('PASS history sections',device,theme,zoom)
  await page.close()
}
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const browser=await chromium.launch({executablePath,headless:true})
  try {
    const url='http://127.0.0.1:'+server.address().port
    for(const tablet of [true,false]){
      for(const [theme,zoom] of [['light',100],['dark',100],['light',70],['dark',120]]){
        await test(browser,url,tablet,theme,zoom)
      }
    }
  } finally {await browser.close();server.close()}
})().catch(error=>{console.error(error);server.close();process.exitCode=1})
