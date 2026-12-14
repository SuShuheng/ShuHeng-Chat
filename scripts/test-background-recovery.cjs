const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [root, executablePath, out] = process.argv.slice(2)
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2' }
const server = http.createServer((req,res) => {
  try {
    const url = new URL(req.url,'http://localhost')
    const p = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)))
    if (!p.startsWith(path.resolve(root)+path.sep) || !fs.statSync(p).isFile()) return res.writeHead(404).end()
    res.writeHead(200, {'Content-Type': mime[path.extname(p)] || 'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  } catch { res.writeHead(404).end() }
})


;(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},locale:'zh-CN',hasTouch:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  await installTurnTitleFixture(page)
  await page.addInitScript(()=>{
   const nativeKey='fixture-background-journal'
   const blank={chats:{},pictures:{},chatPosts:0,imagePosts:0,acks:[],turns:[],hiddenPolls:0,
     cancellations:[],imageRejections:0,hiddenImagePosts:0,recoveryNotes:[],reconnectFaults:0}
   const read=()=>JSON.parse(sessionStorage.getItem(nativeKey)??JSON.stringify(blank))
   const write=x=>sessionStorage.setItem(nativeKey,JSON.stringify(x))
   window.mockJournal=read
   let hidden=false
   Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>hidden?'hidden':'visible'})
   window.leaseAvailable=true
   window.holdFixtureReply=false
   window.rejectOnce=false
   window.hideFixture=()=>{hidden=true;document.dispatchEvent(new Event('visibilitychange'))}
   window.showFixture=()=>{hidden=false;document.dispatchEvent(new Event('visibilitychange'))}
   const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIEkAAAAASUVORK5CYII='
   const sse=(id,...rows)=>({type:'data',id,data:btoa(String.fromCharCode(...new TextEncoder().encode(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join(''))))})
   window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
    if(req.op==='status')return{ready:true,officialKeyReady:true,registry:true,durableChat:true,iosTurnLease:true,durableImages:true,epoch:'mock',mode:'official',format:'messages',model:'deepseek-flash'}
    if(req.op==='modelConnections')return{connections:[
     {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
     {id:'magpie',kind:'magpie',label:'Magpie',base:'https://gateway.example/v1',format:'completions',hasKey:true}
    ],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
    if(req.op==='location')return{status:'denied'}
    if(req.op==='publicPricing')throw Error('offline')
    const book=read()
    if(req.op==='diagnosticStream'){book.recoveryNotes.push(req.kind);write(book);return true}
    if(req.op==='magpieImageCancel'||req.op==='cancel'){
      book.cancellations.push({op:req.op,id:req.jobId??req.id})
      write(book)
      return true
    }
    if(req.op==='iosTurnStatus'){if(hidden){book.hiddenPolls+=1;write(book)}return !hidden||window.leaseAvailable}
    if(req.op==='iosTurnStart'||req.op==='iosTurnEnd'){
     book.turns.push({op:req.op,id:req.taskId,success:req.success,hidden});write(book);return true
    }
    if(req.turnId&&hidden&&window.rejectOnce&&['request','magpieImageRun'].includes(req.op)){
     window.rejectOnce=false
     if(req.op==='magpieImageRun'){book.imageRejections++;write(book)}
     return {iosTurnPaused:true}
    }
    if(req.op==='request'&&req.durableChat){
      if(book.chats[req.id])throw Error('Duplicate POST')
      const payload=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
      const latest=payload.messages.filter(m=>m.role==='user').at(-1)
      const narration=JSON.stringify(latest).includes('[App image tool result:')
      const planner=!narration&&JSON.stringify(latest).includes('User explicitly requests')
      if(!planner&&!narration) book.chatPosts++
      const scenario=JSON.stringify(latest).includes('RECONNECT_BRIDGE')?'reconnect':JSON.stringify(latest).includes('TERMINAL_WITH_TAIL')?'terminal':undefined
      book.chats[req.id]={started:Date.now(),id:req.id,planner,narration,turnId:req.turnId,scenario};write(book)
      if(scenario==='reconnect')throw Error('The native request was accepted, but its callback was lost')
      return true
    }
    if(req.op==='chatContinuityPoll'){
     if(hidden){
      if(!req.hidden||!req.turnId||book.chats[req.id]?.turnId!==req.turnId||!book.turns.some(t=>t.id===req.turnId&&t.op==='iosTurnStart'))
        throw Error('Missing owner of hidden poll')
      book.hiddenPolls+=1;write(book)
      if(!window.leaseAvailable)return {state:'paused'}
     }
     const job=book.chats[req.id]
     if(job?.purged||req.id==='9427c762-ab20-4ee0-a8af-2e8751d8c001')return {state:'gap',events:[],cursor:req.cursor}
     if(!job)return {state:'missing',events:[],cursor:0}
     const id=req.id
     if(job.scenario==='reconnect'&&req.cursor>0&&book.reconnectFaults<5){
      book.reconnectFaults++;write(book)
      if(book.reconnectFaults===3)return {state:'missing',events:[],cursor:0}
      throw Error('simulated WebView bridge dropout after first bytes')
     }
     if(job.scenario==='terminal'){
      const result=[{type:'response',id,status:200,contentType:'text/event-stream'},
       sse(id,{type:'message_start',message:{id,model:'deepseek-flash'}},
        {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
        {type:'content_block_delta',index:0,delta:{type:'text_delta',text:'TAIL_PART_ONE'}}),
       sse(id,{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'_TAIL_PART_TWO'}}),
       {type:'error',id,message:'chat-background-interrupted'}]
      return {state:'done',events:result.slice(req.cursor),cursor:result.length}
     }
     if(job.planner){
      if(window.hideBeforeImage){
       window.hideBeforeImage=false
       window.rejectOnce=true
       window.hideFixture()
      }
      const planner=[{type:'response',id,status:200,contentType:'text/event-stream'},
       sse(id,{type:'message_start',message:{id,model:'deepseek-flash'}},
       {type:'content_block_start',index:0,content_block:{type:'tool_use',id:'mock-image-plan',name:'shuheng_image',input:{action:'generate',prompt:'A planned test image'}}},
       {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}),{type:'end',id}]
      return {state:'done',events:planner.slice(req.cursor),cursor:planner.length}
     }
     if(job.narration){
      const events=[{type:'response',id,status:200,contentType:'text/event-stream'},
       sse(id,{type:'message_start',message:{id,model:'deepseek-flash'}},
       {type:'content_block_start',index:0,content_block:{type:'text',text:'图片已准备好。'}},
       {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}),{type:'end',id}]
      return {state:'done',events:events.slice(req.cursor),cursor:events.length}
     }
     const interim=[{type:'response',id,status:200,contentType:'text/event-stream'},
      sse(id,{type:'message_start',message:{id,model:'deepseek-flash'}},{type:'content_block_start',index:0,content_block:{type:'text',text:''}},
        {type:'content_block_delta',index:0,delta:{type:'text_delta',text:'后台回复开始。'}})]
     const complete=!window.holdFixtureReply&&Date.now()-job.started>3200
     const all=complete?[...interim,
      sse(id,{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'后台回复已完成。'}},{type:'content_block_stop',index:0},
       {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{input_tokens:44,output_tokens:12,cache_creation_input_tokens:0,cache_read_input_tokens:0}},{type:'message_stop'}),
      {type:'end',id}]:interim
     return {state:complete?'done':'pending',events:all.slice(req.cursor),cursor:all.length}
    }
    if(req.op==='magpieImageRun'){
     if(book.pictures[req.jobId])throw Error('Duplicate POST')
     if(!req.jobId)throw Error('Missing durable image identifier')
     if(hidden){
      if(!window.leaseAvailable||!req.turnId||book.turns.findLast(t=>t.id===req.turnId)?.op!=='iosTurnStart')
       throw Error('Image accepted without a live parent turn')
      book.hiddenImagePosts++
     }
     book.imagePosts++;book.pictures[req.jobId]={started:Date.now(),turnId:req.turnId};write(book)
     return{state:'pending'}
    }
    if(req.op==='magpieImagePoll'){
     const job=book.pictures[req.jobId]
     if(!job||job.purged)return{state:'missing'}
     return Date.now()-job.started>3200?{state:'complete',result:{images:[{dataUrl:png,width:1,height:1}]}}:{state:'pending'}
    }
    if(req.op==='chatContinuityAck'||req.op==='magpieImageAck'){
      book.acks.push(req.op);write(book);return true
    }
    if(req.op==='request')throw Error('Unexpected request without continuity')
    return true
   }}}}
   window.markJobMissing=(image=true)=>{
     const book=read()
     Object.values(image?book.pictures:book.chats).at(-1).purged=true
     write(book)
   }
  })
  await page.goto(origin)
  await page.waitForFunction(()=>window.seekDeckUIReady===true && document.querySelector('#root').childElementCount>0)
  const input=page.getByPlaceholder('请输入消息')
  const openSidebar=()=>page.locator('[data-glass-tab=history]').click()
  const rings=page.getByRole('img',{name:'正在运行',exact:true})
  await page.evaluate(()=>{window.holdFixtureReply=true})
  await input.fill('测试恢复对话')
  await input.press('Enter')
  await page.getByText('后台回复开始。',{exact:true}).waitFor()
  await openSidebar()
  await rings.waitFor()
  const runningRow=rings.locator('xpath=..')
  const runningId=await runningRow.getAttribute('data-session-id')
  assert(runningId)
  assert.equal(await runningRow.locator('button[aria-current=page]').count(),1)
  assert.notEqual(await rings.evaluate(r=>getComputedStyle(r).animationName),'none')
  await page.locator('[data-mobile-drawer="left"]').getByRole('button',{name:'开启新对话',exact:true}).click()
  await openSidebar()
  await rings.waitFor()
  assert.equal(await runningRow.getAttribute('data-session-id'),runningId)
  assert.equal(await runningRow.locator('button[aria-current=page]').count(),0)
  if(out){
    fs.mkdirSync(out,{recursive:true})
    await page.screenshot({path:path.join(out,'iphone-running-sidebar.png'),animations:'allow'})
    await page.setViewportSize({width:1024,height:1366})
    await rings.waitFor()
    await page.screenshot({path:path.join(out,'ipad-running-sidebar.png'),animations:'allow'})
    await page.setViewportSize({width:390,height:844})
    const drawer=page.locator('[data-mobile-drawer="left"]')
    if(!await drawer.isVisible())await openSidebar()
    await rings.waitFor()
  }
  await page.emulateMedia({reducedMotion:'reduce'})
  assert.equal(await rings.evaluate(r=>getComputedStyle(r).animationName),'none')
  await page.emulateMedia({reducedMotion:'no-preference'})
  await runningRow.getByRole('button').first().click()
  await page.reload()
  await page.getByText('后台回复开始。后台回复已完成。',{exact:true}).waitFor()
  await page.waitForFunction(()=>window.mockJournal().acks.includes('chatContinuityAck'))
  assert.equal(await page.evaluate(()=>window.mockJournal().chatPosts),1)
  await openSidebar()
  await rings.waitFor({state:'detached'})
  await page.locator('[data-glass-tab=chat]').click()
  await input.fill('留在输入框的草稿')
  await page.reload()
  assert.equal(await input.inputValue(),'留在输入框的草稿')
  await input.fill('/图像生成 测试后台生图')
  await input.press('Enter')
  await page.waitForFunction(()=>window.mockJournal().imagePosts===1)
  await page.evaluate(()=>{window.leaseAvailable=false;window.hideFixture()})
  await page.waitForFunction(()=>window.mockJournal().hiddenPolls>0,{},{timeout:10000})
  assert.equal(await page.evaluate(()=>window.mockJournal().turns.filter(t=>t.op==='iosTurnEnd'&&t.hidden).length),0)
  assert.equal(await page.evaluate(()=>Object.values(window.mockJournal().chats).some(c=>c.narration)),false)
  assert.deepEqual(await page.evaluate(()=>window.mockJournal().cancellations),[])
  await page.evaluate(()=>{window.showFixture();window.hideFixture()})
  await page.waitForTimeout(600)
  assert.equal(await page.evaluate(()=>window.mockJournal().imagePosts),1)
  assert.deepEqual(await page.evaluate(()=>window.mockJournal().cancellations),[])
  await page.evaluate(()=>window.showFixture())
  await page.waitForFunction(()=>{
    const j=window.mockJournal()
    return j.turns.some(t=>t.op==='iosTurnEnd'&&t.success===true) &&
      j.hiddenPolls>0 && Object.values(j.chats).some(c=>c.narration)
  })
  const held=await page.evaluate(()=>window.mockJournal().turns)
  assert(held.some(t=>t.op==='iosTurnEnd'&&held.some(s=>s.op==='iosTurnStart'&&s.id===t.id)),
    'same user turn covers hidden image and final model response')
  await page.reload()
  await page.locator('[data-image-job-state=complete]').waitFor()
  await page.getByText('图片已准备好。',{exact:true}).waitFor()
  await page.waitForFunction(()=>window.mockJournal().acks.includes('magpieImageAck'))
  assert.equal(await page.evaluate(()=>window.mockJournal().imagePosts),1)
  await input.fill('/图像生成 测试系统中断')
  await input.press('Enter')
  await page.waitForFunction(()=>window.mockJournal().imagePosts===2)
  await page.evaluate(()=>window.markJobMissing())
  await page.reload()
  // A lost native job can settle as an uncertain image or a stopped
  // turn depending on which recovery record reached disk. Neither retries.
  await page.locator('[data-model-reply]').last().getByText(/不会自动重试|已停止/).first().waitFor({timeout:10000})
  assert.equal(await page.evaluate(()=>window.mockJournal().imagePosts),2)
  await input.fill('测试没有结果的后台对话')
  await input.press('Enter')
  await page.getByText('后台回复开始。',{exact:true}).waitFor()
  await page.evaluate(()=>window.markJobMissing(false))
  await page.reload()
  await page.getByText(/后台结果无法确认/).waitFor()
  await page.getByText('后台回复开始。',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.mockJournal().chatPosts),2)
  await page.evaluate(()=>{window.leaseAvailable=true;window.hideBeforeImage=true})
  await input.fill('/图像生成 验证许可期间能在后台结束')
  await input.press('Enter')
  await page.waitForFunction(()=>window.mockJournal().imagePosts===3)
  assert.equal(await page.evaluate(()=>window.mockJournal().imageRejections),1)
  assert.equal(await page.evaluate(()=>window.mockJournal().hiddenImagePosts),1)
  await page.evaluate(()=>{window.rejectOnce=true;window.hideFixture()})
  await page.waitForFunction(()=>{
    const j=window.mockJournal()
    return j.turns.some(t=>t.op==='iosTurnEnd'&&t.success===true&&t.hidden&&
      Object.values(j.chats).some(c=>c.narration&&c.turnId===t.id))
  },{},{timeout:15000})
  await page.evaluate(()=>window.showFixture())
  assert.equal(await page.evaluate(()=>window.mockJournal().imagePosts),3)
  assert.equal(await page.evaluate(()=>window.rejectOnce),false)
  assert.deepEqual(await page.evaluate(()=>window.mockJournal().cancellations),[])
  await input.fill('测试多次切换后恢复原有流')
  await input.press('Enter')
  await page.getByText('后台回复开始。',{exact:true}).last().waitFor()
  await page.waitForFunction(()=>window.mockJournal().chatPosts===3)
  const accepted=await page.evaluate(()=>Object.values(window.mockJournal().chats).at(-1).id)
  for(let index=0;index<2;index++){
    await page.evaluate(()=>{window.leaseAvailable=false;window.hideFixture()})
    await page.waitForTimeout(550)
    await page.evaluate(()=>{window.leaseAvailable=true;window.showFixture()})
    await page.waitForTimeout(150)
  }
  await page.waitForFunction(id=>{
    const book=window.mockJournal()
    return book.turns.some(t=>t.op==='iosTurnEnd'&&t.success===true&&t.id===book.chats[id].turnId)
  },accepted,{timeout:15000})
  assert.equal(await page.evaluate(()=>window.mockJournal().chatPosts),3)
  assert.equal(await page.evaluate(()=>window.mockJournal().imagePosts),3)
  assert.deepEqual(await page.evaluate(()=>window.mockJournal().cancellations),[])
  await input.fill('/图像生成 验证明示停止')
  await input.press('Enter')
  await page.waitForFunction(()=>window.mockJournal().imagePosts===4)
  await openSidebar()
  await rings.waitFor()
  await page.locator('[data-glass-tab=chat]').click()
  await page.getByRole('button',{name:'停止生成',exact:true}).click()
  await openSidebar()
  await rings.waitFor({state:'detached'})
  await page.locator('[data-glass-tab=chat]').click()
  await page.waitForFunction(()=>window.mockJournal().cancellations.some(c=>c.op==='magpieImageCancel'))
  const cancelled=await page.evaluate(()=>window.mockJournal())
  assert.equal(cancelled.cancellations.filter(c=>c.op==='magpieImageCancel').length,1)
  assert.equal(cancelled.imagePosts,4)
  const previousAckCount=await page.evaluate(()=>window.mockJournal().acks.filter(a=>a==='chatContinuityAck').length)
  await page.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('chat-demo',12);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
    const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
    const now=Date.now()
    const row={id:'missing-narration',title:'图片总结中断诊断',createdAt:now,updatedAt:now,modelBinding:{connectionId:'magpie',modelId:'audit-model'}}
    tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
    tx.objectStore('sessions').put({...row,rootMessageId:'q',messages:[
      {id:'q',role:'user',content:'生成一张测试图。',parentId:null,selectedChildId:'a',createdAt:now,files:[]},
      {id:'a',role:'assistant',parentId:'q',createdAt:now,status:'streaming',responses:true,imageSummary:'pending',model:'audit-model',
       imageJob:{request:{model:'fixture-image',prompt:'synthetic shape',n:1},images:[{dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIEkAAAAASUVORK5CYII=',width:1,height:1}],state:'complete'},
       chatRecovery:{id:'9427c762-ab20-4ee0-a8af-2e8751d8c001',format:'responses',model:'audit-model',baseBlocks:1},
       blocks:[{type:'text',text:'准备生成图片。'}]},
    ]})
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close()
  })
  await page.reload()
  await page.locator('[data-glass-tab=history]').click()
  await page.getByText('图片总结中断诊断',{exact:true}).first().click()
  const readRecovered=()=>page.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('chat-demo',12);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
    const row=await new Promise((resolve,reject)=>{const r=db.transaction('sessions').objectStore('sessions').get('missing-narration');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
    db.close();return row.messages.find(m=>m.id==='a')
  })
  let msg
  for(let i=0;i<40;i++){
    msg=await readRecovered()
    if(msg.status==='stopped')break
    await page.waitForTimeout(250)
  }
  assert.equal(await page.evaluate(()=>window.mockJournal().acks.filter(a=>a==='chatContinuityAck').length),previousAckCount)
  assert.equal(msg.status,'stopped')
  assert.equal(msg.error.kind,'interrupted')
  assert.equal(msg.imageSummary,'unavailable')
  assert.equal(msg.imageJob.state,'complete')
  assert.equal(await page.evaluate(()=>window.mockJournal().imagePosts),4)
  // Use a fresh official Messages conversation for this fixture.
  await openSidebar()
  await page.locator('[data-mobile-drawer="left"]').getByRole('button',{name:'开启新对话',exact:true}).click()
  const beforeRetry=await page.evaluate(()=>window.mockJournal().chatPosts)
  await input.fill('RECONNECT_BRIDGE')
  await input.press('Enter')
  const expected=page.locator('[data-model-reply]').last()
  await page.waitForFunction(()=>window.mockJournal().reconnectFaults===5,{},{timeout:25000})
  await page.waitForFunction(()=>window.mockJournal().recoveryNotes.includes('replayResumed'))
  await expected.locator('.ds-assistant-message-main-content').getByText(/完成/).waitFor({timeout:12000})
  assert.equal(await page.evaluate(()=>window.mockJournal().chatPosts),beforeRetry+1)
  await input.fill('TERMINAL_WITH_TAIL')
  await input.press('Enter')
  await page.locator('[data-model-reply]').last().getByText('TAIL_PART_ONE_TAIL_PART_TWO',{exact:true}).waitFor()
  await page.locator('[data-model-reply]').last().getByText(/后台结果无法确认/).waitFor()
  assert.equal(await page.evaluate(()=>window.mockJournal().chatPosts),beforeRetry+2)
  assert.deepEqual(errors,[])
  console.log('PASS reconnect: lost submit callback, five temporary read failures, recovered original request without duplicate POST, preserved tail before terminal error')
  console.log('PASS background: hidden tool turn, paused lease, live stream replay without duplicate POST, durable recovery and draft restore')
 }finally{await browser.close();server.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
