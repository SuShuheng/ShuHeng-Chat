const { chromium, webkit } = require('playwright-core')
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
;(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await (executablePath==='webkit'?webkit.launch({headless:true}):chromium.launch({executablePath,headless:true}))
 try{
  for(const profile of [{name:'iPhone',w:390,h:844},{name:'iPad',w:1024,h:768}]){
   const phone=profile.name==='iPhone'
   const page=await browser.newPage({viewport:{width:profile.w,height:profile.h},isMobile:phone,hasTouch:true,locale:'zh-CN',
    userAgent:phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15'})
   page.setDefaultTimeout(10000)
   await page.addInitScript(theme=>{
    localStorage.setItem('chat-demo:locale','zh-CN')
    if(theme) localStorage.setItem('chat-demo:theme-preference',theme)
    window.webkit={messageHandlers:{seekDeck:{postMessage:async r=>{
     if(r.op==='status')return {ready:true,officialKeyReady:true,epoch:'qa',mode:'official',model:'deepseek-flash',format:'messages'}
     if(r.op==='location')return{status:'denied'}
     if(r.op==='modelConnections')return{connections:[{id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true}],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
     return true
    }}}}
   },process.env.SH_REVIEW_THEME)
   await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
   await page.goto(origin)
   await page.locator('textarea:visible').first().waitFor()
   const imgs=await page.evaluate(async()=>{
    const colors=['#8cbaef','#de956f','#64ceb4']
    const images=colors.map((color,i)=>{
     const c=document.createElement('canvas');c.width=144;c.height=96
     const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,144,96)
     ctx.fillStyle='#f8f9fb';ctx.beginPath();ctx.arc(72,48,30,0,Math.PI*2);ctx.fill()
     ctx.fillStyle='#263342';ctx.font='bold 22px sans-serif';ctx.fillText(String(i+1),65,55)
     return {dataUrl:c.toDataURL(),width:144,height:96}
    })
    const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('chat-demo');req.onsuccess=()=>resolve(req.result);req.onerror=reject})
    const now=Date.now()
    const row={id:'trace-demo',title:'工具轨迹测试',createdAt:now,updatedAt:now,modelBinding:{connectionId:'deepseek',modelId:'deepseek-flash'}}
    const thought=(thinking,startedAt)=>({type:'thinking',thinking,startedAt,endedAt:startedAt+2100})
    const image=(positions,order,prompt)=>({state:'complete',request:{model:'fixture',prompt,n:positions.length},images:positions.map(i=>images[i]),traceOrder:order})
    const blocks=[
      thought('先确定要搜索哪些资料。',now-9000),
      {type:'server_tool_use',id:'search1',name:'magpie_web_search',input:{action:'search',queries:['配色趋势']},kind:'search',caller:{type:'direct'}},
      {type:'web_search_tool_result',tool_use_id:'search1',kind:'search',content:[{type:'web_search_result',url:'https://example.com/design',title:'参考资料',snippet:'使用低饱和色',site_name:'Example'}]},
      {type:'server_tool_use',id:'search2',name:'magpie_web_search',input:{action:'search',queries:['插画参考']},kind:'search',caller:{type:'direct'}},
      {type:'web_search_tool_result',tool_use_id:'search2',kind:'search',content:[{type:'web_search_result',url:'https://example.com/illustration',title:'插画参考',snippet:'参考空间布局',site_name:'Example'}]},
      thought('生成两张候选图，再对比补一张。',now-6000),
      thought('最终选第一和第三张。',now-3000),
      {type:'text',text:'最终选定两张示例图。\n\n'+String.fromCharCode(96).repeat(3)+'html\n<title>武汉 · 洪山区｜近三天和未来三天天气幻灯片</title><p>天气示例</p>\n'+String.fromCharCode(96).repeat(3)},
    ]
    const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
    tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
    tx.objectStore('sessions').put({...row,rootMessageId:'q',messages:[
      {id:'q',role:'user',content:'请调研配色并选出两张示例。',parentId:null,selectedChildId:'a',createdAt:now,files:[]},
      {id:'a',role:'assistant',parentId:'q',createdAt:now,status:'done',model:'deepseek-flash',thinking:true,search:true,prefix:false,blocks,
       earlierImageJobs:[image([0,1],6,'输出两个候选')],imageJob:image([2],7,'输出补充候选'),selectedImageIndices:[0,2],imageSelectionByModel:true},
    ]})
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject});db.close()
    return images.map(im=>im.dataUrl)
   })
   await page.reload()
   if(phone)await page.getByRole('button',{name:'打开边栏',exact:true}).click()
   await page.locator('[data-session-id="trace-demo"]').click()
   await page.getByText('最终选定两张示例图。',{exact:true}).waitFor()
   const processHeader=page.locator('[data-turn-process] > button')
   assert.equal(await processHeader.count(),1)
   assert.equal(await processHeader.getAttribute('aria-expanded'),'false')
   assert(await page.getByText('最终选定两张示例图。',{exact:true}).isVisible())
   if(process.argv[4])await page.screenshot({path:path.join(process.argv[4],profile.name+'-Unified-Thinking-Collapsed.png')})
   await processHeader.click()
   const timeline=page.locator('[data-turn-trace]')
   const rows=timeline.locator('[data-turn-tool]')
   assert.equal(await rows.count(),5)
   const thoughts=timeline.locator('[data-thinking-area]')
   assert.equal(await thoughts.count(),3)
   assert.equal(await timeline.locator('details[open]').count(),0)
   const groups=timeline.locator('[data-turn-tool-group]')
   assert.equal(await groups.count(),2)
   const group=groups.last()
   await groups.first().locator(':scope > summary').click()
   assert.match(await group.locator(':scope > summary').innerText(),/已调用工具[\s·]*2 次/)
   assert.equal(await rows.last().isVisible(),false)
   assert.equal(await rows.first().evaluate(e=>getComputedStyle(e).borderTopStyle),'none')
   assert.equal(await rows.first().locator('summary .turn-tool-icon svg').count(),1)
   await rows.first().locator('summary').click()
   await rows.first().getByText('输入',{exact:true}).waitFor()
   await rows.first().getByText('输出',{exact:true}).waitFor()
   await rows.first().getByText(/配色趋势/).waitFor()
   await rows.first().getByText(/使用低饱和色/).waitFor()
   assert.equal(await thoughts.locator('button[aria-expanded=false]').count(),3)
   await thoughts.first().locator('button[aria-expanded=false]').click()
   const inks=await page.locator('[data-model-reply]').evaluate(e=>{
    const ink=sel=>getComputedStyle(e.querySelector(sel)).color
    return {dark:document.body.hasAttribute('data-ds-dark-theme'),body:ink('.ds-assistant-message-main-content'),
      header:ink('[data-turn-process] > button'),thought:ink('.ds-think-content .ds-markdown'),detail:ink('.turn-tool-detail pre')}
   })
   assert.equal(inks.dark,process.env.SH_REVIEW_THEME==='dark')
   assert.equal(await thoughts.locator('[data-thinking-brain]').count(),3)
   assert.equal(await processHeader.locator('[data-thinking-brain]').count(),0)
   const indents=await page.locator('[data-model-reply]').evaluate(e=>{
    const value=sel=>parseFloat(getComputedStyle(e.querySelector(sel)).textIndent)
    return {thought:value('.ds-think-content .ds-markdown-paragraph'),
      answer:value('.ds-assistant-message-main-content .ds-markdown-paragraph')}
   })
   assert.equal(indents.thought,0)
   assert.equal(indents.answer,0)
   for(const ink of [inks.header,inks.thought,inks.detail]) {
    assert.notEqual(ink,inks.body)
    assert(/\/ 0\.68\)|rgba\([^)]+, 0\.68\)/.test(ink),ink)
   }

   const order=await timeline.evaluate(node=>[...node.children].map(e=>
     e.hasAttribute('data-thinking-area')?'thinking':e.hasAttribute('data-turn-tool-group')?'group':e.querySelector('[data-turn-tool]')?.dataset.turnTool))
   assert.deepEqual(order,['thinking','group','thinking','image','thinking','group'])
   if(process.argv[4])await page.screenshot({path:path.join(process.argv[4],profile.name+'-Unified-Thinking-Expanded-100.png')})

   assert.equal(await timeline.getByRole('button',{name:/已思考/}).count(),3)
   const delivered=page.locator('[data-final-images]')
   const sources=await delivered.locator('img').evaluateAll(elements=>elements.map(e=>e.getAttribute('src')))
   assert(sources.includes(imgs[0])&&sources.includes(imgs[2])&&!sources.includes(imgs[1]),'only chosen images are in the folded stack')
   assert.equal(await delivered.locator('button[data-count="2"]').count(),1)
   await rows.first().locator('summary').click()
   await page.mouse.move(1,1)
   if(process.argv[4])await page.screenshot({path:path.join(process.argv[4],profile.name+'-Tool-Group-Collapsed.png')})
   await group.locator(':scope > summary').click()
   assert.equal(await rows.last().isVisible(),true)
   await rows.nth(2).locator('summary').click()
   await rows.nth(2).locator('img').filter({visible:true}).first().waitFor()
   assert((await rows.nth(2).locator('img').evaluateAll(elements=>elements.map(e=>e.getAttribute('src')))).includes(imgs[1]),'rejected candidates remain in audit details')
   assert(!(await delivered.locator('img').evaluateAll(elements=>elements.map(e=>e.getAttribute('src')))).includes(imgs[1]))
   await rows.last().locator('summary').click()
   assert.deepEqual(JSON.parse(await rows.last().locator('pre').last().innerText()),{ids:[1,3]})
   await rows.nth(2).locator('summary').click()
   await rows.last().locator('summary').scrollIntoViewIfNeeded()
   await page.mouse.move(1,1)
   if(process.argv[4])await page.screenshot({path:path.join(process.argv[4],profile.name+'-Tool-Group-Expanded.png')})
   const openSettings = async () => {
    if (phone && await page.getByRole('button',{name:'打开边栏',exact:true}).isVisible()) {
     await page.getByRole('button',{name:'打开边栏',exact:true}).click()
    }
    await page.getByRole('button',{name:'设置',exact:true}).click()
    await page.getByRole('button',{name:'通用设置',exact:true}).or(page.getByRole('tab',{name:'通用设置',exact:true})).click()
   }
   const scale = page.getByRole('combobox',{name:'回复字号'})
   const font = locator=>locator.evaluate(e=>parseFloat(getComputedStyle(e).fontSize))
   const answer = page.getByText('最终选定两张示例图。',{exact:true})
   const originalAnswer = await font(answer)
   const originalTool = await font(rows.first().locator('summary'))
   const composer=page.locator('textarea:visible').first()
   const originalComposer = await font(composer)
   const documentFont = await page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)
   assert.equal(originalAnswer,16)
   assert.equal(originalTool,14)
   await openSettings()
   const appearance=page.getByTestId('general-appearance')
   if(!(await scale.isVisible()))await appearance.locator('summary').click()
   assert.equal(await scale.inputValue(),'100')
   await scale.selectOption('85')
   assert(Math.abs(await font(answer)-originalAnswer*.85)<.1)
   await scale.selectOption('150')
   assert(Math.abs(await font(answer)-originalAnswer*1.5)<.1)
   assert(Math.abs(await font(rows.first().locator('summary'))-originalTool*1.5)<.1)
   assert.equal(await font(composer),originalComposer)
   assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).fontSize),documentFont)
   if(process.argv[4])await page.screenshot({path:path.join(process.argv[4],profile.name+'-Text-Size-Settings.png')})
   await page.reload()
   if(phone)await page.getByRole('button',{name:'打开边栏',exact:true}).click()
   await page.locator('[data-session-id="trace-demo"]').click()
   await answer.waitFor()
   assert.equal(await processHeader.getAttribute('aria-expanded'),'false')
   await processHeader.click()
   assert(Math.abs(await font(answer)-originalAnswer*1.5)<.1,'retained after relaunch')
   await groups.first().locator(':scope > summary').click()
   await group.locator(':scope > summary').click()
   const measure=()=>timeline.locator('summary:visible').evaluateAll(summaries=>summaries.map(summary=>{
    const texts=Array.from(summary.querySelectorAll('.turn-tool-label,small'))
    const sr=summary.getBoundingClientRect()
    return texts.map(element=>{
     const range=document.createRange();range.selectNodeContents(element)
     const rects=[...range.getClientRects()].filter(rect=>rect.width>0)
     const oneLine=rects.length>0&&Math.max(...rects.map(rect=>rect.top))<Math.min(...rects.map(rect=>rect.bottom))
     return {oneLine,full:element.scrollWidth<=element.clientWidth+1,
       inside:element.getBoundingClientRect().right<=sr.right+1,text:element.textContent,isStatus:element.tagName==='SMALL'}
    })
   }))
   const caps=await page.locator('[data-turn-process], [data-narrow-thinking]').evaluateAll(nodes=>nodes.map(e=>{
    const outer=e.hasAttribute('data-turn-process')
    return {cap:parseFloat(getComputedStyle(e).maxBlockSize),expected:window.visualViewport.height*(outer ? .65 : .35)-10}
   }))
   for(const cap of caps)assert(Math.abs(cap.cap-cap.expected)<=1,JSON.stringify(cap))
   const measured=await measure()
   assert(measured.length>=5)
   for(const x of measured.flat())assert(x.oneLine&&x.full&&x.inside,JSON.stringify(x))
   if(phone){
    await page.setViewportSize({width:320,height:700})
    for(const x of (await measure()).flat())assert(x.oneLine&&x.inside&&(!x.isStatus||x.full),JSON.stringify(x))
    await page.setViewportSize({width:profile.w,height:profile.h})
   }
   await rows.first().locator('summary').click()
   await rows.first().getByText('输出',{exact:true}).waitFor()
   const edgeSelectors=['.ds-assistant-message-main-content','[data-turn-process]','[data-turn-tool-group]','[data-turn-tool] > summary','.turn-tool-detail','[data-narrow-thinking]']
   const edges=await answer.locator('xpath=ancestor::*[@data-model-reply][1]').evaluate((root,selectors)=>selectors.map(selector=>{
    const {left,right}=root.querySelector(selector).getBoundingClientRect()
    return [left,right]
   }),edgeSelectors)
   const indent=await processHeader.locator('xpath=following-sibling::*[1]').evaluate(e=>parseFloat(getComputedStyle(e).paddingInlineStart))
   assert(indent>=24&&indent<=32)
   assert(Math.abs(edges[1][0]-edges[0][0])<=1,JSON.stringify(edges))
   for(const edge of edges.slice(2)) {
    assert(Math.abs(edge[0]-edges[0][0]-indent)<=1,JSON.stringify(edges))
    assert(Math.abs(edge[1]-edges[0][1])<=1,JSON.stringify(edges))
   }
   assert.equal(await font(rows.first().locator('.turn-tool-detail')),19.5)
   const bg=await rows.first().locator('.turn-tool-detail').evaluate(e=>getComputedStyle(e).backgroundColor)
   assert(/\/ 0\.64\)|rgba\([^)]+, 0\.64\)/.test(bg),bg)
   await rows.first().locator('summary').evaluate(e=>e.scrollIntoView({block:'nearest'}))
   if(process.argv[4])await page.screenshot({path:path.join(process.argv[4],profile.name+'-Unified-Thinking-Expanded.png')})
   const card=page.getByTestId('code-artifact').filter({has:page.getByText('HTML',{exact:true})})
   await card.getByRole('button',{name:'看源码',exact:true}).waitFor()
   const checkCard=async narrow=>{
    const g=await card.evaluate(card=>{
     const badge=[...card.querySelectorAll('span')].find(e=>e.textContent==='HTML')
     const heading=badge.parentElement
     const actions=[...card.querySelectorAll('button')]
     const box=card.getBoundingClientRect()
     const range=document.createRange();range.selectNodeContents(badge)
     return {badgeLines:range.getClientRects().length,headingBottom:heading.getBoundingClientRect().bottom,
       buttonTop:actions[0].getBoundingClientRect().top,
       inside:actions.every(el=>{const r=el.getBoundingClientRect();return r.left>=box.left&&r.right<=box.right&&el.scrollWidth<=el.clientWidth+1})}
    })
    assert.equal(g.badgeLines,1)
    assert(g.inside,JSON.stringify(g))
    assert.equal(g.buttonTop>=g.headingBottom,narrow,JSON.stringify(g))
   }
   await checkCard(phone)
   if(phone){await page.setViewportSize({width:320,height:700});await checkCard(true);await page.setViewportSize({width:profile.w,height:profile.h})}
   await card.evaluate(e=>e.scrollIntoView({block:'center'}))
   if(process.argv[4])await page.screenshot({path:path.join(process.argv[4],profile.name+'-Code-Card.png')})
   await page.close()
   console.log('PASS',profile.name,'grouped Magpie rows fit at 150%, text size persists, subtle tool details and chosen images verified')
  }
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
