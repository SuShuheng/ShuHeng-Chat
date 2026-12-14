const assert = require('node:assert/strict')
const {waitForChatDatabase}=require('./mock-chat-db.cjs')
const {launch,pageFor,origin}=require('./mock-hotfix-page.cjs')
const one='FIRST REQUEST THAT MUST SURVIVE'
const old='PRIOR COMPLETED QUESTION'
const done='PRIOR COMPLETED ANSWER'
const later='/image SECOND FAILED REQUEST'
const current='What about that?'
const retryText='RETRY CURRENT QUESTION'
const rendered='Verified fixture reply.'
const fixtures=[
  {ua:'iPhone',mobile:true,width:390,height:844,format:'messages',kind:'official'},
  {ua:'iPhone',mobile:true,width:390,height:844,format:'messages',kind:'custom'},
  {ua:'iPad',mobile:false,width:1024,height:768,format:'responses',kind:'custom'},
  {ua:'Android Mobile',mobile:true,width:412,height:915,format:'completions',kind:'custom',android:true},
]
const textContent=turn=>typeof turn.content==='string'?turn.content:
  turn.content.map(part=>part.text??'').join('\n')
const count=(haystack,needle)=>haystack.split(needle).length-1

;(async()=>{
  const browser=await launch()
  try{
    for(const cfg of fixtures){
      const page=await pageFor(browser,cfg)
      const errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      await page.addInitScript(cfg=>{
        const official=cfg.kind==='official'
        const model=official?'deepseek-flash':'fixture/history'
        const binding={connectionId:official?'deepseek':'other',modelId:model}
        window.contextFixture={binding,posts:[],imageRuns:0,searchRuns:0}
        localStorage.setItem('chat-demo:locale','zh-CN')
        localStorage.setItem('chat-demo:custom-deepseek-search','false')
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({
          defaultRef:binding,favorites:[binding],manual:{},efforts:{},
          directory:{[binding.connectionId]:[{id:model,supportsVision:true,contextLimit:64000,efforts:['low']}]},
        }))
        const postMessage=async req=>{
          if(req.op==='status')return {ready:true,registry:true,officialKeyReady:official,mode:cfg.kind,
            format:cfg.format,model,epoch:'failed-context'}
          if(req.op==='modelConnections')return{legacy:binding,connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:official},
            {id:'other',kind:'custom',label:'Fixture',base:'https://fixture.invalid',format:cfg.format,hasKey:true},
            {id:'magpie',kind:'magpie',label:'Magpie',base:'https://fixture.invalid',format:cfg.format,hasKey:true},
          ]}
          if(req.op==='location')return{status:'denied'}
          if(req.op==='prepareVisionFile')return req.kind==='image'?{images:[req.body]}:{text:'SURVIVING_PHOTO_OCR'}
          if(req.op==='magpieImageRun'){window.contextFixture.imageRuns++;throw Error('unexpected historical image generation')}
          if(req.op!=='request')return true
          const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
          if(req.purpose==='deepSeekSearch'||req.purpose==='magpieSearch'){
            window.contextFixture.searchRuns++;throw Error('unexpected historical search')
          }
          const title=req.purpose==='turnTitle'
          if(!title)window.contextFixture.posts.push(body)
          const text=title?'Title fixture':'Verified fixture reply.'
          const frames=cfg.format==='responses'?
            [{type:'response.output_text.delta',delta:text,output_index:0,content_index:0},
              {type:'response.completed',response:{status:'completed',model}}]:
            cfg.format==='completions'?
              [{model,choices:[{delta:{content:text},finish_reason:'stop'}]},'[DONE]']:
              [{type:'message_start',message:{id:req.id,model}},
                {type:'content_block_start',index:0,content_block:{type:'text',text}},
                {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},
                {type:'message_stop'}]
          const bytes=new TextEncoder().encode(frames.map(e=>'data: '+(e==='[DONE]'?e:JSON.stringify(e))+'\n\n').join(''))
          setTimeout(()=>{
            window.seekDeckReceive({type:'response',id:req.id,status:200,contentType:'text/event-stream'})
            window.seekDeckReceive({type:'data',id:req.id,data:btoa(String.fromCharCode(...bytes))})
            window.seekDeckReceive({type:'end',id:req.id})
          },20)
          return true
        }
        if(cfg.android){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=412}
        window.webkit={messageHandlers:{seekDeck:{postMessage}}}
      },cfg)
      await page.goto(origin)
      await waitForChatDatabase(page)
      await page.evaluate(async({one,old,done,later,retryText})=>{
        const db=await new Promise((resolve,reject)=>{
          const r=indexedDB.open('chat-demo');r.onupgradeneeded=()=>r.transaction.abort()
          r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
        })
        const tx=db.transaction(['sessions','sessionSummaries','files'],'readwrite')
        const binding=window.contextFixture.binding
        const time=Date.now()
        const question=(id,content,parentId,selectedChildId,files=[])=>({
          id,role:'user',parentId,selectedChildId,content,files,createdAt:time,
        })
        const answer=(id,parentId,selectedChildId,status,blocks)=>({
          id,role:'assistant',parentId,selectedChildId,createdAt:time,status,prefix:false,
          model:binding.modelId,blocks,...(status==='error'&&{error:{kind:'network',message:'FAILED_ERROR'}}),
        })
        const fail=(id,prev,next)=>answer(id,prev,next,'error',[
          {type:'thinking',thinking:'FAILED_THINKING'},
          {type:'text',text:'FAILED_TEMPLATE',isTemplate:true},
        ])
        const doc={id:'historical-document',serverId:null,name:'notes.txt',
          documentMarkdown:'SURVIVING_DOCUMENT_CONTENT',isImage:false,size:27,mimeType:'text/plain'}
        const absent={id:'missing-photo',serverId:null,name:'missing.png',
          localVision:true,isImage:true,size:200,mimeType:'image/png'}
        const canvas=document.createElement('canvas')
        canvas.width=canvas.height=18
        const context=canvas.getContext('2d')
        context.fillStyle='#3b72a5'
        context.fillRect(0,0,18,18)
        const jpeg=canvas.toDataURL('image/jpeg')
        const blob=new Blob([Uint8Array.from(atob(jpeg.split(',')[1]),c=>c.charCodeAt(0))],{type:'image/jpeg'})
        const pic={id:'historical-photo',name:'photo.jpg',size:blob.size,mimeType:'image/jpeg',
          serverId:null,isImage:true,localVision:true}
        const uploaded={id:'official-doc',name:'official.txt',size:4,mimeType:'text/plain',
          serverId:'file-historical-test',isImage:false}
        tx.objectStore('files').put({id:pic.id,blob})
        for(const row of [
          {id:'first',rootMessageId:'q0',messages:[question('q0',one,null,'a0'),fail('a0','q0',undefined)]},
          {id:'many',rootMessageId:'q1',messages:[
            question('q1',old,null,'a1'),
            answer('a1','q1','q2','done',[{type:'text',text:done}]),
            question('q2',one,'a1','a2',binding.connectionId==='deepseek'?[doc,pic,absent,uploaded]:[doc,pic,absent]),
            fail('a2','q2','q3'),
            question('q3',later,'a2','a3'),
            fail('a3','q3','q-refusal'),
            question('q-refusal','REFUSED_USER','a3','a-refusal'),
            {...answer('a-refusal','q-refusal','q4','done',[{type:'text',text:'REFUSAL_BODY'}]),stopReason:'refusal'},
            question('q4',retryText,'a-refusal','a4'),
            fail('a4','q4',undefined),
            answer('alternate','q2','other-q','done',[{type:'text',text:'SIBLING_REPLY'}]),
            question('other-q','SIBLING_USER','alternate',undefined),
          ]},
        ]){
          const meta={id:row.id,title:row.id==='first'?'First context fixture':'Many context fixture',
            createdAt:time,updatedAt:time,modelBinding:binding}
          tx.objectStore('sessionSummaries').put({...meta,fileIds:[]})
          tx.objectStore('sessions').put({...meta,...row})
        }
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
        db.close()
      },{one,old,done,later,retryText})
      await page.reload()
      const open=async id=>{
        // Tablet history drawers have a text button in addition to the dock target.
        await page.locator('[data-glass-tab=history]').click()
        await page.locator('[data-session-id="'+id+'"]').click()
      }
      const send=async text=>{
        const composer=page.locator('textarea:visible').first()
        await composer.fill(text)
        await composer.press('Enter')
      }
      const result=page.getByText(rendered,{exact:true})
      const requestAt=async index=>{
        await page.waitForFunction(i=>window.contextFixture.posts.length>i,index)
        return await page.evaluate(i=>window.contextFixture.posts[i],index)
      }
      const relevant=b=>(b.input??b.messages).filter(turn=>turn.role==='user'||turn.role==='assistant')
      await open('first')
      await page.getByText(one,{exact:true}).waitFor()
      await send(current)
      await result.waitFor()
      const first=relevant(await requestAt(0))
      assert(first.every(t=>t.role==='user'),'failed answer is not part of the request')
      assert.equal(first.length,cfg.kind==='official'?2:1,'official keeps separate records, compatibility coalesces')
      assert(first.map(textContent).join('\n').includes(one),'first failed request must still be visible to the model')
      assert(first.map(textContent).join('\n').endsWith(current))
      assert(!JSON.stringify(first).includes('FAILED_'))
      await open('many')
      await page.getByText(retryText,{exact:true}).waitFor()
      await page.getByRole('button',{name:'重试',exact:true}).last().click()
      await result.waitFor()
      const secondRequest=await requestAt(1)
      const multi=relevant(secondRequest)
      const plain=multi.map(textContent).join('\n')
      const wire=JSON.stringify(multi)
      for(const token of [old,done,one,later,retryText,'SURVIVING_DOCUMENT_CONTENT'])
        assert.equal(count(plain,token),1,token+' should appear once')
      assert(plain.indexOf(old)<plain.indexOf(done)&&plain.indexOf(done)<plain.indexOf(one)&&
        plain.indexOf(one)<plain.indexOf(later)&&plain.indexOf(later)<plain.indexOf(retryText))
      assert.deepEqual(multi.filter(t=>t.role==='assistant').map(textContent),[done])
      for(const token of ['FAILED_','REFUSAL_BODY','REFUSED_USER','SIBLING_REPLY','SIBLING_USER','missing.png'])
        assert(!wire.includes(token),token+' must not replay')
      assert(cfg.format==='messages'?wire.includes('"type":"base64"'):
        wire.includes('data:image/jpeg;base64,'),'available visual attachment travels through the failed history')
      const left=wire.indexOf('[Earlier unanswered user message;')
      const right=wire.indexOf('[End of earlier unanswered user message.]')
      const photo=wire.indexOf('image/jpeg')
      assert(left>=0&&photo>left&&right>photo&&right<wire.indexOf(retryText),'historical boundary also contains attachments')
      if(cfg.kind==='official')assert(wire.includes('file-historical-test'),'direct Messages preserves uploaded document IDs')
      assert(!plain.includes('User explicitly requests using the image tool for this turn'),
        'an earlier failed /image command is never marked as an explicit request in the current turn')
      assert.deepEqual(await page.evaluate(()=>[
        window.contextFixture.posts.length,window.contextFixture.imageRuns,window.contextFixture.searchRuns,
      ]),[2,0,0])
      assert.deepEqual(errors,[])
      await page.close()
      console.log('PASS context: '+cfg.kind+' '+cfg.format+' first failure, attachments, consecutive incomplete turns and retry branch')
    }
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
