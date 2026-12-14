const assert=require('node:assert/strict')
const {launch,pageFor,origin}=require('./mock-hotfix-page.cjs')
const {installTurnTitleFixture}=require('./mock-turn-title.cjs')
;(async()=>{
 const browser=await launch()
 try{
  const page=await pageFor(browser,{ua:'Linux; Android 15; Mobile',width:390,height:844,mobile:true})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await installTurnTitleFixture(page)
  await page.addInitScript(()=>{
   window.seekDeckAndroid=true
   window.seekDeckAndroidSmallestWidth=390
   window.fixture={posts:0,failures:0,notes:[],ids:[],running:0}
   const x=window.fixture
   const sse=(id,...rows)=>({type:'data',id,data:btoa(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join(''))})
   let active
   window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
    if(req.op==='status')return{ready:true,officialKeyReady:true,registry:true,durableChat:true,androidTurnLease:true,epoch:'android-mock',mode:'official',format:'messages',model:'deepseek-flash'}
    if(req.op==='modelConnections')return{connections:[{id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true}],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
    if(req.op==='location')return{status:'denied'}
    if(req.op==='diagnosticStream'){x.notes.push(req.kind);return true}
    if(req.op==='request'&&req.durableChat){
      x.posts++
      if(active)throw new Error('Unexpected repeated submission')
      active=req.id
      return true
    }
    if(req.op==='chatContinuityPoll'){
      assertMock(req.id===active)
      x.ids.push(req.id)
      const id=req.id
      if(req.cursor===0){
        x.running++
        const initial=[{type:'response',id,status:200,contentType:'text/event-stream'},
         sse(id,{type:'message_start',message:{id,model:'deepseek-flash'}},
          {type:'content_block_start',index:0,content_block:{type:'text',text:'ANDROID_PART_ONE'}})]
        return {state:'running',events:initial,cursor:2}
      }
      assertMock(req.cursor===2)
      if(x.failures++<2)throw new Error('mock native bridge loss')
      const tail=[sse(id,{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'_PART_TWO'}},
        {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}),
        {type:'end',id}]
      return {state:'done',events:tail,cursor:4}
    }
    return true
   }}}}
   function assertMock(ok){if(!ok)throw new Error('Invalid durable request ID or cursor')}
  })
  await page.goto(origin)
  await page.waitForFunction(()=>window.seekDeckAndroidChatReady===true)
  const input=page.getByPlaceholder('请输入消息')
  await input.fill('Android same-request bridge fixture')
  await input.press('Enter')
  await page.getByText('ANDROID_PART_ONE_PART_TWO',{exact:true}).waitFor()
  const x=await page.evaluate(()=>window.fixture)
  assert.equal(x.running,1)
  assert.equal(x.posts,1)
  assert.equal(x.failures,3)
  assert.equal(new Set(x.ids).size,1)
  assert.deepEqual(x.notes,['replayPaused','replayResumed'])
  assert.deepEqual(errors,[])
  console.log('PASS Android running state, bridge dropout, original cursor and one POST')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
