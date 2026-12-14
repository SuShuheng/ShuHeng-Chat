const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const [dist,executablePath,out]=process.argv.slice(2)
const root=path.resolve(dist)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'}
const server=http.createServer((req,res)=>{
  try{
    const name=new URL(req.url,'http://localhost').pathname
    const file=path.resolve(root,'.'+(name==='/'?'/index.html':name))
    if(!file.startsWith(root+path.sep)||!fs.statSync(file).isFile())return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'})
    fs.createReadStream(file).pipe(res)
  }catch{return res.writeHead(404).end()}
})
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try{
    for(const device of [
      {name:'iPhone',width:390,height:844,ua:'iPhone',phone:true},
      {name:'iPad',width:1024,height:768,ua:'iPad'},
      {name:'Android',width:412,height:915,ua:'Android',phone:true},
    ]){
      const page=await browser.newPage({viewport:{width:device.width,height:device.height},locale:'zh-CN',colorScheme:device.name==='iPad'?'light':'dark',hasTouch:true,isMobile:!!device.phone,
        userAgent:'Mozilla/5.0 ('+device.ua+') AppleWebKit/605.1.15'})
      page.setDefaultTimeout(12000)
      const expectedSummary=device.name==='Android'?'LATEST39':'已完成贴纸与代码排版。'
      const errors=[]
      page.on('pageerror',e=>errors.push(String(e)))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(device=>{
        if(device.name==='Android'){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=412}
        const model='codex/gpt-5.4'
        const ref={connectionId:'other',modelId:model}
        localStorage.setItem('chat-demo:locale','zh-CN')
        localStorage.setItem('chat-demo:thinking-display','collapsed')
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:ref,favorites:[ref],manual:{},efforts:{},directory:{other:[{id:model,efforts:['low','high']}]}}))
        window.calls=[]
        window.imageCount=0
        const fence=String.fromCharCode(96).repeat(3)
        const html=fence+'html\n<title>贴纸展示</title><p>离线卡片</p>\n'+fence
        const svg=fence+'svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="21" fill="#3b82f6"/></svg>\n'+fence
        const part=(text)=>({type:'output_text',text})
        const msg=(id,text)=>({id,type:'message',role:'assistant',content:[part(text)]})
        const longSummary='正在准备贴纸版式。 '+ 'LongSingleWordWithoutSpaces'.repeat(12)
        const privateThought='PRIVATE_REASONING_FAKE_ONLY'
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return{ready:true,epoch:'fixture',registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages'}
          if(req.op==='modelConnections')return{connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
            {id:'other',kind:'custom',label:'GPT fixture',base:'https://fixture.invalid/v1',format:'responses',hasKey:true},
            {id:'magpie',kind:'magpie',label:'Magpie',base:'https://magpie.fixture.invalid/v1',format:'completions',hasKey:true}
          ],legacy:ref}
          if(req.op==='location')return{status:'denied'}
          if(req.op==='publicPricing')throw Error('offline fixture')
          if(req.op==='magpieImageRun'){
            window.imageCount++
            await new Promise(resolve=>{window.completeImage=resolve})
            const cv=document.createElement('canvas');cv.width=100;cv.height=72
            const ctx=cv.getContext('2d');ctx.fillStyle='#d8eafe';ctx.fillRect(0,0,100,72)
            ctx.fillStyle='#3067db';ctx.fillRect(13,13,74,46)
            ctx.fillStyle='#ffffff';ctx.font='16px sans-serif';ctx.fillText('GPT',32,41)
            return {images:[{dataUrl:cv.toDataURL(),width:100,height:72}]}
          }
          if(req.op!=='request')return true
          const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
          const id=req.id
          const reply=(type,props={})=>window.seekDeckReceive({type,id,...props})
          const send=(...frames)=>{
            const bytes=new TextEncoder().encode(frames.map(frame=>'data: '+(frame==='[DONE]'?frame:JSON.stringify(frame))+'\n\n').join(''))
            reply('data',{data:btoa(String.fromCharCode(...bytes))})
          }
          const created={type:'response.created',response:{id,model}}
          const finish=output=>{send({type:'response.completed',response:{id,model,output}});reply('end')}
          const open=()=>reply('response',{status:200,contentType:'text/event-stream'})
          if(req.purpose==='turnTitle'){setTimeout(()=>{open();send(created);finish([msg('title','贴纸回归')])},30);return true}
          const narration=JSON.stringify(body.input).includes('[App image tool result:')
          window.calls.push({body,narration})
          if(narration){
            setTimeout(()=>{
              open();send(created,
                {type:'response.output_item.added',output_index:0,item:{id:'reason-final',type:'reasoning'}},
                {type:'response.reasoning_text.delta',output_index:0,item_id:'reason-final',delta:privateThought},
                {type:'response.reasoning_summary_text.done',output_index:0,item_id:'reason-final',text:device.name==='Android'?'<br>':'已完成贴纸与代码排版。'},
                {type:'response.output_text.delta',output_index:1,content_index:1,delta:'\n\n'+svg},
                {type:'response.output_text.done',output_index:1,content_index:0,text:'正在排版的草稿'},
                {type:'response.output_text.delta',output_index:3,...(device.name==='iPhone'?{item_id:'late-progress'}:{}),delta:'迟到标记的过程说明。'})
              if(device.name==='Android')send({type:'response.output_text.delta',output_index:8,delta:'第二份临时草稿不得保留。'})
              window.resolveFinalFixture=()=>finish([{id:'reason-final',type:'reasoning',summary:[{type:'summary_text',text:device.name==='Android'?'<br>':'已完成贴纸与代码排版。'}],
                content:[{type:'reasoning_text',text:privateThought}]},
                {...msg('commentary-final',device.name==='iPhone'?'正在排版的草稿\n\n'+svg:'最终快照里的过程说明也不进正文。'),phase:'commentary'},
                {...msg('final','贴纸和交互示例已完成。\n\n'+svg),phase:'final_answer'},
                {id:'late-progress',type:'message',role:'assistant',phase:'commentary',...(device.name==='Android'&&{content:[part('迟到标记的过程说明。')]})},
                ...(device.name==='Android'?[{...msg('final-two','第二个最终片段已经确认。'),phase:'final_answer'}]:[])])
            },35)
          }else{
            setTimeout(()=>{
              open();send(created,
                {type:'response.output_item.added',output_index:0,item:device.name==='iPhone'?
                  {...msg('progress-zero',''),phase:'commentary'}:{id:'reason',type:'reasoning'}},
                ...(device.name==='Android'?[{type:'response.output_item.added',output_index:6,item:{id:'reason',type:'reasoning'}}]:[]),
                {type:'response.reasoning_text.delta',output_index:0,item_id:'reason',delta:privateThought},
                {type:'response.reasoning_summary_text.delta',output_index:device.name==='Android'?6:0,item_id:'reason',delta:longSummary})
              window.appendSummaryFixture=()=>send(
                {type:'response.reasoning_summary_text.delta',output_index:device.name==='Android'?6:0,item_id:'reason',summary_index:1,delta:'已排好'},
                {type:'response.reasoning_summary_text.delta',output_index:device.name==='Android'?6:0,item_id:'reason',summary_index:1,delta:'布局。'},
                {type:'response.reasoning_summary_text.done',item_id:'reason',summary_index:0,text:'旧摘要不得覆盖最新状态。'})
              window.replaceSummaryFixture=text=>send(
                {type:'response.reasoning_summary_text.done',output_index:device.name==='Android'?6:0,item_id:'reason',summary_index:1,text})
              window.releaseFixture=()=>{
                const call={type:'function_call',id:'img-call',call_id:'call-image',name:'shuheng_image',
                  arguments:JSON.stringify({action:'generate',prompt:'Single simple sticker',n:1,size:'1:1'})}
                send({type:'response.output_text.done',output_index:1,item_id:'intro',content_index:0,text:html},
                  {type:'response.output_item.added',output_index:2,item:{...call,arguments:''}},
                {type:'response.function_call_arguments.delta',output_index:2,item_id:call.id,delta:call.arguments},
                  {type:'response.output_item.added',output_index:6,item:{...msg('commentary',''),phase:'commentary'}},
                  {type:'response.output_text.delta',output_index:6,item_id:'commentary',delta:'这个过程说明不能写进正文。'})
                if(device.name==='iPhone'){
                  finish([msg('intro',html.replace('离线卡片','已校正卡片'))])
                }else{
                  send({type:'response.output_text.done',output_index:4,text:'这些示例使用模拟数据。'},
                    {type:'response.output_text.delta',output_index:5,delta:'临时匿名草稿'})
                  const alias={...call,id:'img-call-alias'}
                  send({type:'response.output_item.added',output_index:3,item:alias},
                    {type:'response.output_item.done',output_index:3,item:alias})
                  finish([msg('anonymous','这些示例使用模拟数据。'),msg('corrected','数据已经核对。'),msg('intro',html.replace('离线卡片','已校正卡片')),
                    {...call,id:'img-call-reindexed'}])
                }
              }
            },35)
          }
          return true
        }}}}
      },device)
      await page.goto(origin)
      const composer=page.locator('textarea:visible').first()
      await composer.fill('/图像生成 生成一张贴纸并附 HTML 和 SVG 示例；只给我代码，不要渲染。')
      await composer.press('Enter')
      const reply=page.locator('[data-model-reply]').last()
      const status=reply.locator('[data-response-public-status]')
      await page.waitForFunction(()=>Boolean(window.releaseFixture))
      const heading=reply.locator('[data-turn-process] > button')
      await reply.locator('[data-turn-connecting]').waitFor({state:'hidden'})
      await status.waitFor()
      assert.equal(await heading.isDisabled(),true,'public status alone has no disclosure')
      assert.equal(await heading.getAttribute('aria-expanded'),null)
      assert.equal(await reply.getByTestId('thinking-steps').count(),0)
      assert.equal(await reply.locator('[data-narrow-thinking]').count(),0)
      const detail=reply.locator('[data-response-summary-detail]')
      await page.evaluate(()=>window.appendSummaryFixture())
      await page.evaluate(()=>window.replaceSummaryFixture('HEAD17 '+ 'Earlier content. '.repeat(25)+' LATEST39'))
      // Before the tool starts, a summary-only turn plays the latest text.
      await page.waitForFunction(()=>document.querySelector('[data-response-public-status]')?.getAttribute('aria-label')?.endsWith('LATEST39'))
      assert.match(await status.getAttribute('aria-label'),/^HEAD17 .*LATEST39$/)
      assert.ok(await heading.evaluate(el=>{
        const orb=el.querySelector('[data-work-orb]').getBoundingClientRect()
        const preview=el.querySelector('[data-response-public-status] bdi').getBoundingClientRect()
        return preview.left>=orb.right && preview.left-orb.right<12
      }),'summary follows immediately after the orb')
      await heading.scrollIntoViewIfNeeded()
      await status.locator('bdi').evaluate(node=>{
        window.publicFrames=[node.textContent]
        const observer=new MutationObserver(()=>window.publicFrames.push(node.textContent))
        observer.observe(node,{childList:true,subtree:true,characterData:true})
        window.stopPublicFrames=()=>observer.disconnect()
      })
      await page.waitForFunction(()=>window.publicFrames.filter(frame=>frame.endsWith('LATEST39')).length>=2)
      const frames=await page.evaluate(()=>{window.stopPublicFrames();return window.publicFrames})
      assert.ok(frames.some((frame,i)=>i>0&&frame.length<frames[i-1].length),'the current status retypes')
      assert.ok(frames.every(frame=>!frame.includes('HEAD17')),'older summary never replays')

      await page.evaluate(()=>window.releaseFixture())
      await page.waitForFunction(()=>Boolean(window.completeImage))
      await reply.locator('[data-turn-tool=image][data-tool-state=busy]').waitFor({state:'attached'})
      const action=heading.locator('[data-turn-live-state]')
      await heading.scrollIntoViewIfNeeded()
      await action.getByText('正在生成图像',{exact:true}).waitFor()
      assert.equal(await status.count(),0,'tool activity takes precedence over the prior summary')
      assert.equal(await heading.isEnabled(),true,'actual tool records enable disclosure')
      await heading.click()
      await reply.locator('[data-turn-image-live]').waitFor()
      await heading.scrollIntoViewIfNeeded()
      assert.equal(await reply.locator('[data-narrow-thinking]').count(),0)
      await action.getByText('正在生成图像',{exact:true}).waitFor()
      assert.doesNotMatch(await action.innerText(),/调用/)
      if(out)await page.screenshot({path:path.join(out,device.name+'-GPT-Tool.png')})
      assert.equal(await heading.locator('[data-work-orb=working]').count(),1)
      assert.doesNotMatch(await heading.innerText(),/工作中|\d+ 秒/)
      assert.ok(await heading.evaluate(el=>{
        const orb=el.querySelector('[data-work-orb]').getBoundingClientRect()
        const preview=el.querySelector('[data-turn-live-state] bdi').getBoundingClientRect()
        return preview.left>=orb.right && preview.left-orb.right<12
      }),'the direct tool action follows the orb')

      await page.evaluate(()=>window.completeImage())
      const body=reply.locator('.ds-assistant-message-main-content')
      await page.waitForFunction(()=>Boolean(window.resolveFinalFixture))
      assert.doesNotMatch(await reply.innerText(),/正在排版的草稿|迟到标记的过程说明|第二份临时草稿/)
      await page.evaluate(()=>window.resolveFinalFixture())
      await body.getByText('贴纸和交互示例已完成。',{exact:true}).waitFor()
      await reply.locator('[data-final-images]').waitFor()
      assert.deepEqual(await page.evaluate(()=>[window.calls.length,window.imageCount]),[2,1])
      assert.ok(await page.evaluate(()=>window.calls.every(({body})=>body.reasoning?.summary==='auto')))
      assert.equal(await body.locator('[data-testid=code-artifact]').count(),0)
      assert.equal(await body.locator('.md-code-block-banner').getByText('html',{exact:true}).count(),1)
      assert.equal(await body.locator('.md-code-block-banner').getByText('svg',{exact:true}).count(),1)
      assert.ok((await body.innerText()).indexOf('贴纸和交互示例已完成。')<(await body.innerText()).toLowerCase().indexOf('svg'))
      if(device.name!=='iPhone'){
        assert.equal(await body.getByText('这些示例使用模拟数据。',{exact:true}).count(),1)
        const full=await body.innerText()
        assert.doesNotMatch(full,/临时匿名草稿/)
        assert.match(full,/数据已经核对。/)
        assert.ok(full.indexOf('这些示例使用模拟数据。')<full.toLowerCase().indexOf('html'),'terminal message order wins over arrival order')
      }
      assert.equal(await reply.locator('[data-turn-process] [data-kind]').count(),0)
      assert.doesNotMatch(await reply.innerText(),/PRIVATE_REASONING|正在排版的草稿/)
      assert.equal(await status.count(),0,'completed header has no live summary')
      assert.match(await heading.innerText(),/^耗时 \d+ 秒$/)
      if(out){fs.mkdirSync(out,{recursive:true});await heading.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,device.name+'-GPT-Responses.png')})}
      await reply.locator('[data-turn-process] > button').click()
      await reply.locator('[data-turn-tool=image]').waitFor()
      assert.equal(await status.count(),0,'completed header has no live summary')
      assert.ok(await heading.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      assert.doesNotMatch(await body.innerText(),/过程说明|第二份临时草稿/)
      if(device.name==='Android')await body.getByText('第二个最终片段已经确认。',{exact:true}).waitFor()
      if(out){await heading.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,device.name+'-GPT-Responses-expanded.png')})}
      assert.equal(await reply.locator('[data-turn-trace] [data-kind]').count(),0)
      assert.equal(await reply.locator('[data-narrow-thinking]').count(),0)
      assert.equal(await detail.count(),0)
      assert.equal(await status.count(),0)
      assert.doesNotMatch(await reply.getByTestId('thinking-steps').innerText(),/已排好布局|已完成贴纸与代码排版|PRIVATE_REASONING/)
      assert.equal(await heading.locator('[data-turn-live-state]').count(),0)
      await page.waitForFunction(async expectedSummary=>{
        return await new Promise(resolve=>{
          const open=indexedDB.open('chat-demo')
          open.onerror=()=>resolve(false)
          open.onsuccess=()=>{
            const db=open.result
            const rows=db.transaction('sessions').objectStore('sessions').getAll()
            rows.onsuccess=()=>{
              const session=rows.result.find(s=>s.title==='贴纸回归')
              const a=session?.messages.find(m=>m.role==='assistant')
              resolve(Boolean(a?.responses&&a.responseSummary?.endsWith(expectedSummary)&&!a.responsePhases&&
                a.blocks.some(b=>b.type==='text'&&b.text.includes('贴纸和交互示例已完成。'))&&
                a.blocks.some(b=>b.type==='text'&&b.text.includes('已校正卡片'))&&
                !JSON.stringify(a).includes('离线卡片')&&
                !JSON.stringify(a).includes('PRIVATE_REASONING')))
              db.close()
            }
            rows.onerror=()=>{db.close();resolve(false)}
          }
        })
      },expectedSummary)
      assert.deepEqual(errors,[])
      console.log('PASS GPT Responses '+device.name+': summary-only trace, image loop, done/terminal snapshots, HTML/SVG in body, no raw reasoning')
      await page.close()
    }
  }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
