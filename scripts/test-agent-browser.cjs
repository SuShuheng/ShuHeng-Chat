// Local production-web integration, plus an isolated opaque frame exercising the native controller.
const {waitForChatDatabase}=require('./mock-chat-db.cjs')
const {setZoom,measure,expectScale}=require('./measure-agent-zoom.cjs')
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const [assets,chrome,shots]=process.argv.slice(2)
const root=path.resolve(assets),origin='http://127.0.0.1:35000'
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf'}
const seed=async()=>{
 const db=await new Promise((yes,no)=>{const r=indexedDB.open('chat-demo');r.onsuccess=()=>yes(r.result);r.onerror=no})
 const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
 for(const id of ['simple','agent']){
  const now=Date.now(),session={id,title:id==='agent'?'潮汐与天气':'普通聊天',createdAt:now,updatedAt:now,...(id==='agent'&&{agentMode:true})}
  const cards=['青岛 · 潮汐','武汉 · 天气'].map((title,i)=>({
   id:'render_'+String(i).repeat(32),kind:'html',revision:1,title,
   source:[
    '<title>'+title+'</title>','<style>','body {','  margin: 0; padding: 30px;',
    '  background: #112a43; color: white;','  font: 16px/1.5 system-ui;',
    '  min-height: 180vh;','}','small {','  color: #9cead7; letter-spacing: 3px;','}',
    'h1 {','  font-size: 60px; font-weight: 300;','  letter-spacing: -2px; margin: 48px 0 0;','}',
    'input {','  width: 100%; box-sizing: border-box;','  font: inherit; padding: 10px 14px;',
    '  border: 1px solid #fff3;','  border-radius: 12px; color: white;','  background: #ffffff0f;','}',
    'input::placeholder { color: #b6cadd; }','footer { position: fixed; inset: auto 0 0; height: 62px; pointer-events: none; background: linear-gradient(165deg, transparent, #63ddd123); }','section {','  margin-top: 48px; padding: 20px;',
    '  border-radius: 20px;','  background: #ffffff0f;','}','b {','  display: block; height: 6px;',
    '  margin-top: 10px; border-radius: 5px;','  background: #74d8c4;','}','</style>',
    '<small>'+title+'</small>','<h1>'+(i?'12°':'1.8 m')+'</h1>',
    '<p>'+(i?'多云，傍晚转晴':'正在涨潮，预计午后到达峰值')+'</p>',
    '<input type="text" placeholder="地点备注">','<section>','  <small>示例数据 · 仅用于预览</small>',
    ...[42,70,95,60].map((p,j)=>'  <p>'+(j+1)*3+':00<b style="width:'+p+'%"></b></p>'),'</section><footer aria-hidden="true"></footer>'
   ].join('\n')
  }))
  const fence=String.fromCharCode(96).repeat(3)
  tx.objectStore('sessionSummaries').put({...session,fileIds:[]})
  tx.objectStore('sessions').put({...session,rootMessageId:id+'-q',messages:[
   {id:id+'-q',role:'user',content:'展示两个天气页面',parentId:null,selectedChildId:id+'-a',createdAt:now,files:[]},
   {id:id+'-a',role:'assistant',status:'done',model:'deepseek-flash',prefix:false,parentId:id+'-q',createdAt:now,
    ...(session.agentMode&&{artifactTools:true,renderRevisions:cards,deliveryRefs:cards.map(c=>({kind:'render',id:c.id}))}),
    blocks:[{type:'text',text:session.agentMode?'两个页面可以分别打开，也可以切换查看。':fence+'html\n'+cards[0].source+'\n'+fence}]}
  ]})
 }
 await new Promise((yes,no)=>{tx.oncomplete=yes;tx.onerror=no});db.close()
}
async function controller(browser){
 const p=await browser.newPage(),script=fs.readFileSync(path.join(root,'preview-controller.txt'),'utf8')
 await p.route('**/*',route=>route.request().url()===origin+'/'?route.fulfill({contentType:'text/html',body:'<html></html>'}):route.abort())
 await p.goto(origin)
 await p.setContent(script+'<iframe sandbox="allow-scripts" width="370" height="550"></iframe>')
 await p.locator('iframe').evaluate((frame,s)=>{frame.srcdoc=s+'<main><p id="result">Hello</p><input type="text" placeholder="City"><input type="password"><button onclick="document.querySelector(\'p\').textContent=document.querySelector(\'input\').value">Apply</button><form><button>Purchase</button></form><script>console.error("private")</script></main>'},script)
 await p.waitForFunction(()=>window.__shPreview({action:'ready'},''))
 let count=0
 const run=async cmd=>{
  const ticket=String(++count).padStart(24,'0')
  assert(await p.evaluate(([q,t])=>window.__shPreview(q,t),[cmd,ticket]))
  await p.waitForFunction(t=>!!window.__shPreview(null,t),ticket)
  return p.evaluate(t=>JSON.parse(window.__shPreview(null,t)),ticket)
 }
 const first=await run({action:'read'})
 assert.deepEqual(first.controls.map(c=>c.label),['City','Apply'])
 const second=await run({action:'input',ref:first.controls[0].ref,text:'青岛'})
 assert.equal((await run({action:'click',ref:first.controls[1].ref})).error,'stale_ref')
 assert.match((await run({action:'click',ref:second.controls[1].ref})).visible,/青岛/)
 assert.deepEqual((await run({action:'errors'})).errors,[{kind:'console',line:0}])
 await p.frameLocator('iframe').locator('input[type=text]').pressSequentially('sensitive')
 assert.equal((await run({action:'read'})).error,'private_input')
 await p.close()
 console.log('controller OK')
}
// Optional: run the same UI against the instrumented bundle from build-agent-browser-fixture.sh.
// Simulated native transport intentionally holds the receipt while the user switches tabs.
function nativeHarness(){
 if(window!==top)return
 // Test-only projection of the native WebView into Chromium. Mirrors the native
 // two-pixel top/left blue and bottom/right pink observation layer, never an app feature.
 const frames=new Map()
 const projection=q=>{
  if(q.op==='codePreviewShow'&&!frames.has(q.id)){
   const el=document.createElement('div'),frame=document.createElement('iframe'),lock=document.createElement('div')
   el.hidden=true;el.dataset.fixture=q.id
   el.style.cssText='position:fixed;overflow:hidden;z-index:0'
   if(!document.getElementById('fixture-native-layer')){
    const style=document.createElement('style')
    style.id='fixture-native-layer'
    style.textContent='#root{position:relative;z-index:1} body:has([data-preview-floating-native]) #root {pointer-events:none} [data-fixture] [data-observer]{pointer-events:auto}'
    document.head.append(style)
   }
   frame.style.cssText='width:100%;height:100%;display:block;border:0'
   frame.sandbox='';frame.srcdoc=q.html
   lock.className='sh-browser-glow'
   lock.dataset.observer=''
   el.append(frame,lock);document.body.append(el);frames.set(q.id,{el,frame,lock})
  }
  const item=frames.get(q.id)
  if(!item)return
  const {el,frame,lock}=item
  if(q.op==='codePreviewReset'){el.remove();frames.delete(q.id);return}
  if(q.op==='codePreviewHide')el.hidden=true
  if(!q.background&&(q.op==='codePreviewShow'||q.op==='codePreviewMove')){
   el.hidden=false;Object.assign(el.style,{left:q.x+'px',top:q.y+'px',width:q.width+'px',height:q.height+'px'})
  }
  const active=window.locked?.id===q.id
  lock.hidden=!active;frame.inert=active
  lock.style.pointerEvents=active?'auto':'none'
 }
 window.seen=[]
 window.webkit={messageHandlers:{seekDeck:{postMessage:async q=>{
  if(q.op==='status')return {ready:true,officialKeyReady:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'test'}
  if(q.op.startsWith('codePreview')||q.op.startsWith('browser'))window.seen.push(q)
  if(q.op==='codePreviewMove'&&q.floating&&window.rejectMove){
   window.rejectMove=false
   window.rejected=q.id
   projection({op:'codePreviewHide',id:q.id})
   window.holdReplacement=true
   return false
  }
  if(q.op==='codePreviewShow'&&q.floating&&window.holdReplacement){
   window.holdReplacement=false
   await new Promise(resolve=>{window.resumeReplacement=()=>{window.resumeReplacement=null;resolve()}})
  }
  if(q.op.startsWith('codePreview'))projection(q)
  if(q.op==='browserObserve'){
   if(q.active){
    if(window.locked)return false
    window.locked={id:q.id,ticket:q.ticket}
   }else if(window.locked?.ticket===q.ticket)window.locked=null
   projection(q);return true
  }
  if(['browserAction','browserReady','browserReceipt'].includes(q.op)&&(window.locked?.id!==q.id||window.locked?.ticket!==q.ticket))return false
  if(q.op==='browserReady')return !window.unready
  if(q.op==='browserReceipt'){
   await new Promise(resolve=>{window.releaseBrowser=()=>{window.releaseBrowser=null;resolve()}})
   return JSON.stringify({ok:true,visible:'agent result',controls:[]})
  }
  if(q.op==='browserReadPublic'){
   await new Promise(resolve=>{window.releaseBrowser=()=>{window.releaseBrowser=null;resolve()}})
   return '<script>window.bad=1</script>'
  }
  return q.op.startsWith('codePreview')||q.op==='browserAction'
 }}}}
 window.evict=(id,token)=>{
  if(window.locked?.id===id)window.locked=null
  projection({op:'codePreviewReset',id})
  window.seekDeckReceive({type:'previewEvicted',id,token})
 }
 window.startBrowser=(req)=>{
  const state=window.__browser.getState()
  const cards=new Map(state.tabs.filter(t=>!t.copy).map(t=>[t.id,{id:t.id,kind:'html',source:t.code,revision:1,title:t.name}]))
  window.cards=cards
  window.result=null
  window.__tool(req,{sessionId:state.sessionId,signal:new AbortController().signal,cards}).then(r=>window.result=r)
 }
}
const picker=async page=>{
 assert.equal(await page.locator('#conversation-details [role=tablist]:visible,.sh-tabstrip').count(),0)
 await page.locator('.sh-pages-trigger').click()
 await page.locator('.sh-pages [aria-current=page]:focus').waitFor()
}
const choose=async(page,n)=>{await picker(page);await page.locator('.sh-pages>div>button:first-child').nth(n).click()}
const closePage=async(page,n)=>{await picker(page);await page.locator('.sh-pages>div>button:last-child').nth(n).click()}
async function isolate(page,shot){
 const id='render_'+'0'.repeat(32),other='render_'+'1'.repeat(32)
 const begin=async req=>page.evaluate(r=>window.startBrowser(r),req)
 const result=async()=>{await page.waitForFunction(()=>!!window.result);return page.evaluate(()=>window.result)}
 const pending=()=>page.waitForFunction(()=>typeof window.releaseBrowser==='function')
 const release=()=>page.evaluate(()=>window.releaseBrowser())
 const selected=()=>page.evaluate(()=>window.__browser.getState().preview.id)
 assert.equal(await selected(),other)
 await begin({action:'list'})
 assert.deepEqual((await result()).pages.map(t=>t.page),[id,other])
 await begin({action:'open',id});await pending()
 assert.equal(await selected(),other)
 await shot('other')
 await picker(page)
 assert(await page.locator('.sh-pages > div:first-child .sh-agent-work').isVisible())
 await shot('busy-menu')
 await page.locator('.sh-pages>div>button:first-child').first().click()
 await page.locator('[data-fixture]:visible [data-observer]:visible').waitFor()
 assert(await page.locator('.sh-pages-trigger .sh-agent-work').isVisible())
 assert(await page.locator('[data-fixture]:visible iframe').evaluate(el=>el.inert))
 await shot('observer')
 const surface=page.locator('[data-fixture]:visible')
 const observed=await surface.boundingBox()
 assert(Math.abs(observed.y+observed.height-page.viewportSize().height)<=1,'native preview behind bottom chrome')
 const footprint=await page.evaluate(()=>window.seen.findLast(e=>e.floating&&e.id===window.locked.id))
 assert.equal(footprint.controls.length,3)
 assert(footprint.controls.every(c=>c.y+c.height<=footprint.y+footprint.height))
 await page.locator('.sh-more').click()
 await page.waitForFunction(()=>window.seen.at(-1).intercept===true)
 const resets=await page.evaluate(()=>window.seen.filter(e=>e.id===window.locked.id&&/codePreview(Hide|Reset|Show)/.test(e.op)).length)
 await page.getByRole('menuitem',{name:'全屏查看'}).click()
 await page.waitForFunction(()=>window.seen.at(-1).controls?.length===1)
 assert(await page.locator('[data-browser-fullscreen]').isVisible())
 assert.equal(await page.locator('.sh-pages-trigger:visible').count(),0)
 assert.deepEqual(await surface.boundingBox(),observed)
 assert(await surface.locator('[data-observer]').isVisible())
 assert.equal(await page.evaluate(()=>window.seen.filter(e=>e.id===window.locked.id&&/codePreview(Hide|Reset|Show)/.test(e.op)).length),resets)
 await shot('observer-fullscreen')
 await page.locator('[data-browser-back]').click()
 await page.waitForFunction(()=>window.seen.at(-1).controls?.length===3)
 assert.deepEqual(await surface.boundingBox(),observed)
 assert.equal(await page.evaluate(()=>window.locked.id),id)
 // A tiny same-window resize must not keep the stale native composition.
 // The simulated platform rejects and parks one move, but does not abort Agent.
 const startSize=page.viewportSize()
 await page.evaluate(()=>window.rejectMove=true)
 await page.setViewportSize({width:startSize.width-3,height:startSize.height-4})
 await page.waitForFunction(()=>typeof window.resumeReplacement==='function')
 assert.equal(await page.evaluate(()=>window.rejected),id)
 assert.equal(await page.locator('[data-preview-floating-native]').count(),0)
 assert(await page.locator('[data-browser-back]').isVisible())
 assert.equal(await page.evaluate(()=>window.locked.id),id)
 await page.evaluate(()=>window.resumeReplacement())
 await page.locator('[data-preview-floating-native]').waitFor()
 await page.setViewportSize(startSize)
 await page.locator('[data-browser-back]').click()
 await page.locator('.glass-browser[data-working]').waitFor()
 await shot('busy-dock')
 await page.locator('.glass-browser[data-working]').click()
 assert.equal(await page.evaluate(()=>window.locked.id),id)
 await page.locator('.sh-more').click()
 await shot('busy-actions')
 await page.getByRole('menuitem',{name:'打开交互副本'}).click()
 const copy=await selected()
 assert.match(copy,/^copy-[a-f0-9]{24}$/)
 assert.equal(await page.evaluate(()=>window.locked.id),id)
 assert.equal(await page.locator('[data-observing]').count(),0)
 const input=page.frameLocator('[data-fixture="'+copy+'"] iframe').locator('input')
 await input.fill('已在副本中输入 · 青岛栈桥')
 await input.blur()
 assert.equal(await page.frameLocator('[data-fixture="'+id+'"] iframe').locator('input').inputValue(),'')
 await shot('copy')
 await picker(page);await shot('copy-menu');await page.keyboard.press('Escape')
 await page.locator('.sh-pages-trigger:focus').waitFor()
 await choose(page,1)
 await release()
 assert.deepEqual(await result(),{ok:true,page:id,untrusted:true,visible:'agent result',controls:[]})
 assert.equal(await selected(),other)
 const events=await page.evaluate(()=>window.seen)
 const target=events.filter(e=>e.op==='browserAction')
 assert.equal(target.length,1);assert.equal(target[0].id,id)
 assert(!events.some(e=>e.op==='codePreviewReset'&&e.id===other))
 assert.equal(new Set(events.filter(e=>e.op==='codePreviewShow'&&e.id===id).map(e=>e.token)).size,1)
 assert.equal(await page.evaluate(()=>window.locked),null)
 await begin({action:'list'})
 const pages=(await result()).pages
 assert.equal(pages.find(p=>p.page===copy).card,id)
 await begin({action:'open',url:'https://example.org/'});assert.equal((await result()).error,'network_disabled')
 await page.evaluate(()=>window.unready=true)
 await begin({action:'read',page:id});assert.equal((await result()).error,'page_not_ready')
 assert.equal(await page.evaluate(()=>window.seen.filter(e=>e.op==='browserAction').length),1)
 await page.evaluate(()=>window.unready=false)
 await begin({action:'read',page:copy});await pending()
 assert.equal(await page.evaluate(()=>window.locked.id),copy)
 await release();assert.equal((await result()).page,copy)
 const updated=await page.evaluate(([id,copy,other])=>{
  const store=window.__browser.getState()
  const prior=store.tabs.find(t=>t.id===other)
  const card=window.cards.get(id)
  window.cards.set(id,{...card,source:'<p>Revised</p>',revision:2})
  window.__reconcile(store.sessionId,true,window.cards,false)
  const tabs=window.__browser.getState().tabs
  return [tabs.find(t=>t.id===id).code,tabs.find(t=>t.id===copy).code,tabs.find(t=>t.id===other)===prior]
 },[id,copy,other])
 assert.deepEqual(updated,['<p>Revised</p>','<p>Revised</p>',true])
 await closePage(page,-1)
 // Parked renderer eviction invalidates a submitted action without selecting it,
 // and never launches it again until an explicit UI reopen.
 await begin({action:'click',page:id,ref:'a'.repeat(24)+':0'});await pending()
 const priorToken=await page.evaluate(id=>window.seen.filter(e=>e.op==='browserAction'&&e.id===id).at(-1).token,id)
 const started=await page.evaluate(()=>window.seen.filter(e=>e.op==='browserAction').length)
 await page.evaluate(([id,token])=>window.evict(id,token),[id,priorToken])
 assert.equal((await result()).error,'page_evicted_do_not_replay')
 await release()
 assert.equal(await selected(),other)
 await page.locator('.sh-pages-trigger').click()
 assert.match(await page.locator('.sh-pages [role=menuitem]').filter({hasText:'青岛'}).textContent(),/已暂停/)
 await page.locator('.sh-pages [role=menuitem]').filter({hasText:'青岛'}).click()
 assert(await page.getByRole('button',{name:'重新打开'}).isVisible())
 await begin({action:'open',page:id})
 assert.equal((await result()).error,'page_evicted_reopen_manually')
 assert.equal(await page.evaluate(()=>window.seen.filter(e=>e.op==='browserAction').length),started)
 await page.getByRole('button',{name:'重新打开'}).click()
 await page.waitForFunction(id=>window.__browser.getState().states[id]==='running',id)
 const nextToken=await page.evaluate(id=>window.seen.filter(e=>e.op==='codePreviewShow'&&e.id===id).at(-1).token,id)
 assert.notEqual(priorToken,nextToken)
 await page.evaluate(([id,token])=>window.evict(id,token),[id,priorToken])
 assert.equal(await page.evaluate(id=>window.__browser.getState().states[id],id),'running')
 await choose(page,1)
 await begin({action:'read',page:id});await pending()
 await closePage(page,0)
 await release()
 assert.equal((await result()).error,'page_changed')
 assert.equal(await selected(),other)
 await begin({action:'open',id:other});await pending()
 await page.evaluate(()=>window.__prefs.setState({browser:false}))
 await release()
 assert.equal((await result()).error,'page_changed')
 await begin({action:'read',page:other});assert.equal((await result()).error,'browser_unavailable')
 await page.evaluate(()=>window.__prefs.setState({browser:true,network:true}))
 await begin({action:'open',url:'https://example.org/'});await pending()
 await page.evaluate(()=>{
  window.__reconcile('simple',false,new Map(),false)
  window.__reconcile('agent',true,new Map(),false)
 })
 assert(!(await result()).ok)
 const network=await page.evaluate(()=>window.seen.filter(e=>['browserReadPublic','browserCancelPublic'].includes(e.op)))
 assert.equal(network.length,2)
 assert.equal(network[0].ticket,network[1].ticket)
 await release()
 await page.evaluate(()=>window.__prefs.setState({browser:true,network:true}))
 await begin({action:'open',url:'https://example.org/'});await pending()
 await page.evaluate(()=>window.__prefs.setState({network:false}))
 assert.equal((await result()).error,'network_disabled')
 assert.equal(await page.evaluate(()=>window.seen.filter(e=>e.op==='browserCancelPublic').length),2)
 await release()
 assert.equal(await page.evaluate(()=>window.__browser.getState().tabs.length),0)
 console.log('Browser target isolation, close/revoke, readiness + exactly-once dispatch OK')
}
;(async()=>{
 const browser=await chromium.launch({executablePath:chrome,headless:true})
 try{
  await controller(browser)
  for(const cfg of [{device:'iPhone',width:390,height:844,dark:true},{device:'iPad',width:1024,height:768},{device:'Android',width:360,height:800},{device:'iPhone-landscape',width:844,height:390,safe:true,reduce:true,dark:true},{device:'desktop',width:1280,height:800,dark:true}]){
   const page=await browser.newPage({viewport:{width:cfg.width,height:cfg.height},locale:'zh-CN',hasTouch:true,isMobile:cfg.device!=='desktop',colorScheme:cfg.dark?'dark':'light',reducedMotion:cfg.reduce?'reduce':'no-preference',userAgent:'Mozilla/5.0 ('+cfg.device+') AppleWebKit/605.1.15'})
   const errors=[],unexpected=[]
   page.on('pageerror',e=>errors.push(e.message))
   page.setDefaultTimeout(5000)
   await page.route('**/*',r=>{
    const url=r.request().url()
    if(url.startsWith('data:'))return r.continue()
    if(!url.startsWith(origin+'/')){unexpected.push(url);return r.abort()}
    try{
     const pathname=decodeURIComponent(new URL(url).pathname)
     const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname))
     if(!file.startsWith(root+path.sep)||!fs.statSync(file).isFile())throw Error()
     return r.fulfill({path:file,contentType:mime[path.extname(file)]??'application/octet-stream'})
    }catch{return r.fulfill({status:404,body:'Not found'})}
   })
   await page.addInitScript(()=>{
    if(window!==top)return
    localStorage.setItem('chat-demo:locale','zh-CN')
    localStorage.setItem('chat-demo:agent-scope-v1',JSON.stringify({enabled:true,browser:true,network:false}))
   })
   if(process.env.AGENT_BROWSER_TEST)await page.addInitScript(nativeHarness)
   const shot=async(name)=>{if(shots){fs.mkdirSync(shots,{recursive:true});await page.waitForTimeout(400);await page.screenshot({path:path.join(shots,cfg.device+'-browser-'+name+'.png')})}}
   try{
    await page.goto(origin);await waitForChatDatabase(page);await page.evaluate(seed);await page.reload()
    const enter=async id=>{await page.locator('[data-glass-tab=history]').click();await page.locator('[data-session-id='+id+']').click()}
    const preview=idx=>page.locator('[data-kind=html]').nth(idx).getByRole('button',{name:'预览',exact:true}).click()
    if(cfg.safe)await page.evaluate(()=>{
      const frame=document.querySelector('.glass-app')
      frame.style.setProperty('--app-safe-left','47px')
      frame.style.setProperty('--app-safe-right','47px')
    })
    await enter('agent');await shot('no-pages');await preview(0)
    await page.locator('[data-browser-back]').click()
    await shot('dock')
    await preview(1)
    if(process.env.AGENT_BROWSER_TEST){await isolate(page,shot);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);await page.close();continue}
    if(process.env.TODO_ZOOM){
     const browserMetrics={}
     for(const percent of [100,70,120]){
      await page.locator('[data-browser-back]').click()
      await setZoom(page,percent)
      await page.locator('[data-glass-tab=chat]').click()
      await page.locator('.glass-browser:visible').click()
      await page.locator('.sh-browser-bottom > button').evaluateAll(es=>Promise.all(es.flatMap(el=>el.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished))))
      const base=browserMetrics[percent]={
       capsule:await measure(page,'.sh-pages-trigger'),
       ring:await measure(page,'.sh-pages-trigger svg:last-child'),
       back:await measure(page,'[data-browser-back]'),
       more:await measure(page,'.sh-more'),
      }
      await picker(page)
      await page.locator('.sh-pages').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
      base.pages=await measure(page,'.sh-pages')
      base.row=await measure(page,'.sh-pages button:first-child')
      await shot('zoom-'+percent+'-pages')
      await page.keyboard.press('Escape')
      await page.locator('.sh-more').click()
      await page.locator('.sh-actions').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
      base.actions=await measure(page,'.sh-actions')
      await shot('zoom-'+percent+'-actions')
      await page.keyboard.press('Escape')
     }
     expectScale(browserMetrics,[['capsule','height',44],['back','width',44],['more','width',44],['ring','height']])
     console.log(cfg.device+' Browser zoom metrics '+JSON.stringify(browserMetrics))
     await page.locator('[data-browser-back]').click();await setZoom(page,100)
     await page.locator('[data-glass-tab=chat]').click();await page.locator('.glass-browser:visible').click()
    }
    await choose(page,0)
    assert.equal(await page.locator('[data-glass-tab]').count(),0)
    const before=await page.getByTestId('code-preview-content').boundingBox()
    assert(before.y<1,'no header or reserved tab-strip above preview')
    const frame=page.frameLocator('iframe[title="青岛 · 潮汐"]')
    const behind=await page.locator('iframe[title="青岛 · 潮汐"]').boundingBox()
    assert(Math.abs(behind.y+behind.height-cfg.height)<=1,'full-height underlay behind Dock')
    if(cfg.safe)assert(behind.x>=46&&behind.x+behind.width<=cfg.width-46,JSON.stringify(behind))
    assert.equal(await page.locator('[data-right-pane-grip]:visible').count(),0)
    assert.equal(await page.locator('.sh-float-dock').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)')
    const regions=await page.evaluate(()=>{
     const back=document.querySelector('[data-browser-back]').getBoundingClientRect()
     const menu=document.querySelector('.sh-pages-trigger').getBoundingClientRect()
     return [document.elementFromPoint(back.x+back.width/2,back.y+back.height/2)?.closest('[data-browser-back]')!=null,
       document.elementFromPoint((back.right+menu.left)/2,back.y+back.height/2)?.tagName]
    })
    assert.deepEqual(regions,[true,'IFRAME'])
    const input=frame.locator('input')
    await input.fill('同一页的内容')
    await page.locator('.sh-more').click()
    await page.getByRole('menuitem',{name:'全屏查看'}).click()
    assert(await page.getByRole('button',{name:'恢复浏览器控件'}).isVisible())
    assert.equal(await page.locator('.sh-pages-trigger:visible,.sh-more:visible').count(),0)
    assert.equal(await input.inputValue(),'同一页的内容')
    await shot('fullscreen')
    await page.locator('[data-browser-back]').click()
    assert(await page.locator('.sh-pages-trigger').isVisible())
    if(cfg.reduce)assert.equal(await page.locator('.sh-pages-trigger svg').first().evaluate(el=>getComputedStyle(el).animationName),'none')
    assert.equal(await input.inputValue(),'同一页的内容')
    await shot('preview')
    await page.locator('.sh-pages-trigger').click()
    await shot('menu')
    assert.deepEqual(await page.getByTestId('code-preview-content').boundingBox(),before)
    await page.locator('.sh-pages [role=menuitem]').filter({hasText:'武汉'}).click()
    assert.match(await page.locator('.sh-pages-trigger').innerText(),/武汉/)
    await page.locator('.sh-more').click()
    await page.locator('.sh-actions button:focus').waitFor()
    await page.keyboard.press('End')
    assert.match(await page.locator('.sh-actions button:focus').innerText(),/关闭页面/)
    await page.keyboard.press('Escape');await page.locator('.sh-more:focus').waitFor()
    await page.locator('.sh-more').click()
    await shot('actions')
    await page.getByRole('menuitem',{name:'查看源代码'}).click()
    await page.getByTestId('code-preview-source').waitFor();await shot('source')
    await page.locator('.sh-more').click()
    await page.getByRole('menuitem',{name:'渲染预览'}).click()
    await page.locator('[data-browser-back]').click()
    await page.locator('.glass-browser:visible').click()
    await closePage(page,-1)
    await closePage(page,0)
    assert(!await page.locator('.glass-browser').isVisible())
    await enter('simple');await preview(0)
    await page.locator('#right-tab-preview').waitFor();await shot('simple')
    assert(!await page.locator('.glass-browser').isVisible())
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
    console.log(cfg.device,'OK')
   }catch(e){console.log(errors,await page.locator('body').innerText().then(s=>s.slice(0,360)));await shot('diagnostic');throw e}
   await page.close()
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
