const {chromium,webkit}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const [dist,executablePath,out]=process.argv.slice(2)
const root=path.resolve(dist)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'}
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
  const browser=process.env.THINKING_WEBKIT==='1'?await webkit.launch({headless:true}):
    await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']})
  const failures=[]
  try{
    for(const device of [
      {name:'iPhone',width:390,height:844,phone:true},
      {name:'iPad',width:1024,height:768},
      {name:'Android',width:412,height:915,phone:true},
    ])for(const format of ['completions','responses','magpie-gpt','responses-interleaved','completions-interleaved','messages','deepseek-responses','magpie-deepseek-responses','magpie-qwen-responses']){
      if(process.env.THINKING_FORMATS && !process.env.THINKING_FORMATS.split(',').includes(format))continue
      const config={...device,format,display:device.name==='Android'?'collapsed':'expanded'}
      const page=await browser.newPage({viewport:{width:device.width,height:device.height},locale:'zh-CN',colorScheme:device.phone?'dark':'light',hasTouch:true,isMobile:!!device.phone,
        userAgent:'Mozilla/5.0 ('+device.name+') AppleWebKit/605.1.15'})
      page.setDefaultTimeout(6000)
      const errors=[]
      page.on('pageerror',e=>errors.push(String(e)))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(({name,format,display})=>{
        if(name==='Android'){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=412}
        const plain=/(?:deepseek|qwen)-responses$/.test(format)
        const magpie=format.startsWith('magpie-')
        const wire=plain?'responses':magpie?'completions':format.replace('-interleaved','')
        const model=plain?(format==='magpie-qwen-responses'?'ollama/Qwen4-Flash':'opencode/deepseek-v4.1-flash'):magpie?'codex/gpt-6.3-astra':wire==='responses'?'codex/gpt-5.4':wire==='messages'?'claude-sonnet-4-6':'deepseek-v4-pro'
        const ref={connectionId:magpie?'magpie':'other',modelId:model}
        localStorage.setItem('chat-demo:locale','zh-CN')
        localStorage.setItem('chat-demo:thinking-display',display)
        localStorage.setItem('chat-demo:thinking','true')
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:ref,favorites:[ref],manual:{},efforts:{},directory:{[ref.connectionId]:[{id:model,efforts:['high']}]}}))
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return{ready:true,epoch:'fixture',registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages'}
          if(req.op==='modelConnections')return{connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
            {id:ref.connectionId,kind:magpie?'magpie':'custom',label:'Offline fixture',base:'https://fixture.invalid/v1',format:wire,hasKey:true}
          ],legacy:ref}
          if(req.op==='location')return{status:'denied'}
          if(req.op==='publicPricing')throw Error('offline fixture')
          if(req.op!=='request')return true
          const id=req.id
          const reply=(type,props={})=>window.seekDeckReceive({type,id,...props})
          const send=(...frames)=>{
            const bytes=new TextEncoder().encode(frames.map(frame=>'data: '+(frame==='[DONE]'?frame:JSON.stringify(frame))+'\n\n').join(''))
            reply('data',{data:btoa(String.fromCharCode(...bytes))})
          }
          if(req.format!==wire)throw Error('Unexpected requested protocol: '+req.format)
          const responses=wire==='responses'
          const messages=wire==='messages'
          let early=''
          let block=-1
          let thinking=false
          const stopBlock=()=>{if(block>=0)send({type:'content_block_stop',index:block});thinking=false}
          const startBlock=(type,text='')=>send({type:'content_block_start',index:++block,
            content_block:type==='thinking'?{type,thinking:''}:{type,text}})
          const delta=(reasoning,part=0)=>{
            if(messages){
              if(!thinking){stopBlock();startBlock('thinking');thinking=true}
              send({type:'content_block_delta',index:block,delta:{type:'thinking_delta',thinking:reasoning}})
              return
            }
            if(plain){
              const event=magpie?'response.reasoning_summary_text.delta':'response.reasoning_text.delta'
              send({type:event,output_index:part*2,item_id:'think-'+part,summary_index:0,content_index:0,delta:reasoning})
              return
            }
            send(responses?
            {type:'response.reasoning_summary_text.delta',output_index:0,item_id:'summary-1',summary_index:part,delta:reasoning}:
            {id,model,choices:[{delta:{reasoning_content:reasoning}}]})
          }
          const finish=text=>{
            if(responses)send({type:'response.completed',response:{id,model,output:[{type:'message',role:'assistant',phase:'final_answer',id:'message',
              content:[{type:'output_text',text:early+text}]}]}})
            else if(messages){
              stopBlock()
              startBlock('text',text)
              stopBlock()
              send({type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:24}},{type:'message_stop'})
            }
            else send({id,model,choices:[{delta:{content:text}}]},{id,model,choices:[{delta:{},finish_reason:'stop'}]},'[DONE]')
            reply('end')
          }
          setTimeout(()=>{
            reply('response',{status:200,contentType:'text/event-stream'})
            send(responses?{type:'response.created',response:{id,model}}:messages?{type:'message_start',message:{id,model,role:'assistant',content:[]}}:{id,model,choices:[{delta:{role:'assistant'}}]})
            if(req.purpose==='turnTitle'){finish('动画设计');return}
            if(responses&&!plain)send({type:'response.reasoning_text.delta',item_id:'summary-1',delta:'PRIVATE_MARKER'})
            window.pushThinking=delta
            window.emitPreamble=value=>{
              early=value
              if(responses)send(
                {type:'response.output_item.added',output_index:1,item:{id:'message',type:'message',role:'assistant',phase:'final_answer',content:[]}},
                {type:'response.output_text.delta',item_id:'message',output_index:1,content_index:0,delta:value})
              else if(messages){
                stopBlock()
                startBlock('text')
                send({type:'content_block_delta',index:block,delta:{type:'text_delta',text:value}})
                stopBlock()
                // Opaque Anthropic thinking is never decoded or displayed.
                send({type:'content_block_start',index:++block,content_block:{type:'redacted_thinking',data:'PRIVATE_MARKER'}},
                  {type:'content_block_stop',index:block})
              }else send({id,model,choices:[{delta:{content:value}}]})
            }
            window.finishPlain=()=>{
              const part=magpie?{summary:[{type:'summary_text',text:'第二段明文：已经核对。'}]}:{content:[{type:'reasoning_text',text:'第二段明文：已经核对。'}]}
              send({type:'response.output_item.done',output_index:2,item:{type:'reasoning',id:'think-1',...part}})
            }
            window.endBatchedFixture=()=>{
              const parts=['`','``html\n','<p>动画','设计已完成。</p>','\n```']
              if(responses){
                // On iPad simulate a gateway that sends the entire next batch only at completion.
                if(name!=='iPad')for(const delta of parts)send({type:'response.output_text.delta',output_index:1,item_id:'message',content_index:0,delta})
              }else{
                for(const content of parts)send({id,model,choices:[{delta:{content}}]})
              }
              finish(responses?parts.join(''):'')
            }
            window.endFixture=()=>finish('动画设计已完成。')
          },30)
          return true
        }}}}
      },config)
      try {
        await page.goto(origin)
        const input=page.locator('textarea:visible').first()
        await input.fill('用 SVG 写一个骑自行车的动画。')
        await input.press('Enter')
        await page.waitForFunction(()=>!!window.pushThinking)
        const area=page.locator('[data-turn-process]').last()
        const heading=area.locator(':scope > button')
        const pane=area.getByTestId('thinking-steps')
        const header=heading.locator((!/(?:deepseek|qwen)-responses$/.test(format)&&/responses|magpie/.test(format))?'[data-response-public-status]':'[data-testid=turn-thought-preview]')
        const screenshot=async label=>{
          if(!out)return
          fs.mkdirSync(out,{recursive:true})
          await page.screenshot({path:path.join(out,[device.name,format,label].join('-')+'.png')})
        }
        const expectTail=async marker=>{
          await header.filter({hasText:marker}).waitFor()
          const result=await header.evaluate((node,marker)=>{
            const text=node.querySelector('bdi').firstChild
            const range=document.createRange()
            range.setStart(text,text.length-marker.length)
            range.setEnd(text,text.length)
            const part=range.getBoundingClientRect(),slot=node.getBoundingClientRect()
            const button=node.closest('button')
            return {inside:part.right<=slot.right+1&&part.left>=slot.left-1&&part.width>0&&part.top>=slot.top-2&&part.bottom<=slot.bottom+2,
              fits:button.scrollWidth<=button.clientWidth+1,displayed:text.data.endsWith(marker)}
          },marker)
          assert.deepEqual(result,{inside:true,fits:true,displayed:true},'newest characters are actually inside the visible preview')
        }
        const connecting=page.locator('[data-turn-connecting]')
        await connecting.waitFor()
        assert.equal(await connecting.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)')
        assert.equal(await area.count(),0,'metadata and hidden reasoning are not displayable tokens')
        await screenshot('connecting')
        const phase=area.locator('[data-narrow-thinking] > button')
        const summary=format==='responses'
        assert.equal(await phase.count(),0)
        if(/(?:deepseek|qwen)-responses$/.test(format)){
          const prose=page.locator('[data-model-reply]').last().locator('.ds-assistant-message-main-content')
          // Metadata and whitespace alone must not create an empty disclosure.
          await page.evaluate(()=>window.pushThinking(' '))
          assert.equal(await area.count(),0)
          await page.evaluate(()=>window.pushThinking('首段明文：从第一个字就可以展开。'))
          await header.getByText('首段明文：从第一个字就可以展开。',{exact:true}).waitFor()
          assert.equal(await heading.isEnabled(),true)
          assert.equal(await heading.getAttribute('aria-expanded'),String(config.display==='expanded'))
          if(config.display!=='expanded')await heading.tap()
          assert.equal(await phase.count(),1)
          assert.equal(await phase.first().getAttribute('aria-expanded'),'true')
          await pane.getByTestId('narrow-thinking-steps').getByText(/从第一个字/).waitFor()
          assert.equal(await area.locator('[data-response-public-status]').count(),0)
          await screenshot('first-plaintext')
          await page.evaluate(()=>window.emitPreamble('我先说明处理方式。'))
          await prose.getByText('我先说明处理方式。',{exact:true}).waitFor()
          await page.evaluate(()=>window.pushThinking('第二段明文：已经核对。',1))
          await header.getByText('第二段明文：已经核对。',{exact:true}).waitFor()
          if(await heading.getAttribute('aria-expanded')==='false')await heading.tap()
          assert.equal(await phase.count(),2)
          assert.equal(await phase.first().getAttribute('aria-expanded'),'false')
          if(await phase.last().getAttribute('aria-expanded')==='false')await phase.last().tap()
          await pane.getByTestId('narrow-thinking-steps').getByText('第二段明文：已经核对。',{exact:true}).waitFor()
          await page.evaluate(()=>window.finishPlain())
          await area.locator('[data-narrow-thinking] > button[aria-expanded="false"]').nth(1).waitFor({state:'attached'})
          await page.evaluate(()=>window.endFixture())
          await prose.getByText('我先说明处理方式。动画设计已完成。',{exact:true}).waitFor()
          assert.doesNotMatch(await prose.innerText(),/明文/)
          assert.equal(await area.locator('[data-response-public-status]').count(),0)
          await heading.tap()
          assert.equal(await phase.count(),2,'a done snapshot must not duplicate a thought')
          assert.deepEqual(errors,[])
          console.log('PASS '+device.name+' '+format+' first plaintext disclosure, phase clocks, and final prose')
          continue
        }
        if(format.endsWith('-interleaved')||format==='messages'){
          const publicSummary=format==='responses-interleaved'
          const prose=page.locator('[data-model-reply]').last().locator('.ds-assistant-message-main-content')
          const first='第一阶段：先整理。'
          const second='第二阶段：正在复查。'
          const early='我先说明处理方式。'
          await page.evaluate(v=>window.pushThinking(v,0),first)
          await header.filter({hasText:first}).waitFor()
          await page.evaluate(v=>window.emitPreamble(v),early)
          await prose.getByText(early,{exact:true}).waitFor()
          if(publicSummary)assert.equal(await heading.locator('[data-work-orb=working]:not([data-work-paused])').count(),1)
          await page.evaluate(v=>window.pushThinking(v,1),second)
          await header.filter({hasText:second}).waitFor()
          assert.equal(await header.getAttribute('aria-label'),second)
          assert.equal(await area.getByText(early,{exact:true}).count(),0,'early prose must not move into the work panel')
          await prose.getByText(early,{exact:true}).waitFor()
          assert.equal(await heading.locator('[data-work-orb=working]:not([data-work-paused])').count(),1)
          assert.equal(await heading.isDisabled(),publicSummary)
          if(!publicSummary){
            if(await heading.getAttribute('aria-expanded')==='false')await heading.tap()
            assert.equal(await phase.count(),2)
            assert.equal(await phase.first().getAttribute('aria-expanded'),'false')
            // If the outer panel just opened, the narrow panel keeps the user's default.
            if(await phase.last().getAttribute('aria-expanded')==='false')await phase.last().tap()
            await pane.getByText(second,{exact:true}).waitFor()
          }else{
            assert.equal(await phase.count(),0)
            assert.equal(await pane.count(),0)
          }
          assert.doesNotMatch(await prose.innerText(),/第一阶段|第二阶段|PRIVATE_MARKER/)
          assert.doesNotMatch(await area.innerText(),/PRIVATE_MARKER/)
          await screenshot('interleaved')
          if(publicSummary){
            await page.evaluate(()=>window.endBatchedFixture())
            await prose.getByText(early,{exact:true}).waitFor()
            await prose.locator('.md-code-block').first().waitFor()
            assert.equal(await prose.locator('[data-testid=code-artifact]').count(),0)
            assert.equal((await prose.innerText()).includes('```html'),false)
          } else {
            await page.evaluate(()=>window.endFixture())
            await prose.getByText(early+'动画设计已完成。',{exact:true}).waitFor()
          }
          assert.equal(await area.getByText(/我先说明/).count(),0)
          assert.equal(await heading.locator('[data-work-paused]').count(),1)
          assert.deepEqual(errors,[])
          console.log('PASS '+device.name+' '+format+' early prose, resumed thinking, and final body')
          continue
        }
        if(format==='magpie-gpt'){
          const prose=page.locator('[data-model-reply]').last().locator('.ds-assistant-message-main-content')
          const early='我会把场景和交互代码放在同一个页面。'
          await page.evaluate(()=>window.pushThinking('**旧状态**'))
          await header.getByText('旧状态',{exact:true}).waitFor()
          await page.evaluate(early=>window.emitPreamble(early),early)
          await prose.getByText(early,{exact:true}).waitFor()
          await page.evaluate(()=>{
            window.pushThinking('**检查视角**')
            window.pushThinking('**校对轮组**')
            window.pushThinking('**准备最终代码**')
          })
          await header.getByText('准备最终代码',{exact:true}).waitFor()
          assert.equal(await header.getAttribute('aria-label'),'准备最终代码')
          assert.equal(await phase.count(),0)
          assert.equal(await pane.count(),0)
          assert.equal(await heading.isDisabled(),true)
          assert.equal(await heading.getAttribute('aria-expanded'),null)
          assert.equal(await heading.locator('[data-work-orb=working]:not([data-work-paused])').count(),1)
          assert.equal(await area.getByText(early,{exact:true}).count(),0)
          await screenshot('magpie-early-prose')
          await page.evaluate(()=>window.endBatchedFixture())
          await prose.getByText(early,{exact:true}).waitFor()
          await prose.locator('.md-code-block').first().waitFor()
            assert.equal(await prose.locator('[data-testid=code-artifact]').count(),0)
          assert.equal((await prose.innerText()).includes('```html'),false)
          await screenshot('batch-boundary')
          assert.equal(await header.count(),0)
          assert.equal(await heading.isDisabled(),true)
          // Recreate the structure of the attached legacy export without
          // storing the user's actual conversation in the test repository.
          await page.waitForFunction(async()=>{
            return await new Promise(resolve=>{
              const o=indexedDB.open('chat-demo')
              o.onsuccess=()=>{
                const db=o.result,t=db.transaction('sessions','readwrite'),s=t.objectStore('sessions'),q=s.getAll()
                let found=false
                q.onsuccess=()=>{
                  const session=q.result.find(it=>it.modelBinding?.modelId==='codex/gpt-6.3-astra')
                  const a=session?.messages.find(it=>it.role==='assistant'&&it.responses&&it.status==='done')
                  if(!a)return
                  found=true
                  delete a.responses
                  delete a.responseSummary
                  a.blocks=[
                    {type:'thinking',thinking:'**旧阶段****中间阶段**',elapsedSeconds:20},
                    {type:'text',text:'旧记录里提前输出的正文。',citations:[]},
                    {type:'thinking',thinking:'**另一阶段****最后阶段**',elapsedSeconds:85},
                    {type:'text',text:'最后正文仍然保留。',citations:[]}]
                  s.put(session)
                }
                t.oncomplete=()=>{db.close();resolve(found)}
                t.onerror=()=>{db.close();resolve(false)}
              }
              o.onerror=()=>resolve(false)
            })
          })
          await page.reload()
          await prose.getByText(/旧记录里提前输出的正文/).waitFor()
          assert.match(await prose.innerText(),/最后正文仍然保留/)
          assert.equal(await phase.count(),0)
          assert.equal(await pane.count(),0)
          assert.equal(await heading.isDisabled(),true)
          assert.deepEqual(errors,[])
          console.log('PASS '+device.name+' Magpie GPT: early prose, latest status, no disclosure, and legacy history')
          continue
        }
        await page.evaluate(()=>{
          const selector='[data-turn-process] > button bdi'
          window.framesSeen=[]
          new MutationObserver(()=>{
            const frame=document.querySelector(selector)?.textContent
            if(frame&&frame!==window.framesSeen.at(-1))window.framesSeen.push(frame)
          }).observe(document.querySelector('[data-model-reply]'),{childList:true,subtree:true,characterData:true})
          window.pushThinking('正在规划车轮转速。')
        })
        if(summary){
          await connecting.waitFor({state:'hidden'})
          await header.getByText('正在规划车轮转速。',{exact:true}).waitFor()
          const noDetails=async()=>{
            assert.equal(await heading.isDisabled(),true)
            assert.equal(await heading.getAttribute('aria-expanded'),null)
            assert.equal(await pane.count(),0)
            assert.equal(await phase.count(),0)
          }
          await noDetails()
          await heading.locator('[data-work-orb=working]:not([data-work-paused])').waitFor()
          await page.waitForFunction(()=>window.framesSeen.some((frame,i,all)=>i&&frame.length<all[i-1].length))
          await header.getByText('正在规划车轮转速。',{exact:true}).waitFor()
          await page.evaluate(()=>window.pushThinking('## 校验\n**车轮** *速度* '+String.fromCharCode(96)+'24fps'+String.fromCharCode(96)+
            ' [来源](https://fixture.invalid/summary) ~~旧~~ <img src=x>',1))
          await header.locator('strong').filter({hasText:'车轮'}).waitFor()
          await header.locator('em').filter({hasText:'速度'}).waitFor()
          await header.locator('code').filter({hasText:'24fps'}).waitFor()
          await header.locator('u').filter({hasText:'来源'}).waitFor()
          await header.locator('s').filter({hasText:'旧'}).waitFor()
          assert.doesNotMatch(await header.getAttribute('aria-label'),/https:|\*|<img/)
          assert.equal(await header.locator('a,img,iframe,script').count(),0)
          await screenshot('summary-only-active')
          await page.evaluate(()=>window.endFixture())
          await page.locator('.ds-assistant-message-main-content').getByText('动画设计已完成。',{exact:true}).waitFor()
          await noDetails()
          assert.match((await heading.innerText()).trim(),/^耗时 \d+ 秒$/)
          assert.equal(await header.count(),0)
          assert.equal(await heading.locator('[data-work-paused] circle').count(),19)
          await screenshot('summary-only-finished')
          await page.evaluate(()=>{window.endFixture=undefined})
          await input.fill('只回复正文，不调用工具。')
          await input.press('Enter')
          await page.waitForFunction(()=>!!window.endFixture)
          const plain=page.locator('[data-model-reply]').last()
          await plain.locator('[data-turn-connecting]').waitFor()
          assert.equal(await plain.locator('[data-turn-process]').count(),0)
          await page.evaluate(()=>window.endFixture())
          await plain.locator('.ds-assistant-message-main-content').waitFor()
          const plainHeading=plain.locator('[data-turn-process] > button')
          assert.equal(await plainHeading.isDisabled(),true)
          assert.equal(await plainHeading.getAttribute('aria-expanded'),null)
          assert.match((await plainHeading.innerText()).trim(),/^耗时 \d+ 秒$/)
          assert.equal(await plain.locator('[data-response-public-status], [data-testid=thinking-steps]').count(),0)

          assert.deepEqual(errors,[])
          console.log('PASS '+device.name+' summary without tools is never expandable')
          continue
        }
        await heading.locator('[data-work-orb=working]').waitFor()
        await header.filter({hasText:'正在规划车轮转速。'}).waitFor()
        assert.equal(await phase.count(),summary?0:1)
        if(!summary)assert.equal(await phase.getAttribute('aria-expanded'),'true')
        assert.equal(await header.getAttribute('aria-label'),'正在规划车轮转速。')
        assert.equal(await header.locator('bdi').getAttribute('aria-hidden'),'true')
        if(out)await screenshot('first')
        if(device.name==='iPhone'||device.name==='iPad'){
          const frames=await page.evaluate(()=>window.framesSeen)
          assert.ok(frames.length>=3,'multiple visible typewriter frames: '+JSON.stringify(frames))
          await page.waitForTimeout(1340)
          assert.equal(await page.evaluate(()=>window.framesSeen.length),frames.length,'plain thought never loops')
        }
        if(device.name==='iPhone'){
          // Bursts faster than the typewriter's clock must not continuously
          // defer the first character or force a replay of earlier text.
          const samples=await page.evaluate(async()=>{
            const frames=new Set()
            for(const char of '正在检查骑车动画，核对下一帧的车轮和车架是否能衔接，调整背景。RAPID97'){
              window.pushThinking(char)
              await new Promise(r=>setTimeout(r,12))
              frames.add(document.querySelector('[data-turn-process] > button bdi')?.textContent)
            }
            return frames.size
          })
          assert.ok(samples>=4,'header moves during rapid deltas')
          await expectTail('RAPID97')
        }
        const initial=await heading.getAttribute('aria-expanded')
        const toggle=await heading.isEnabled()
        await page.evaluate(()=>{
          // Same part and no line breaks: exceed both old prefix limits.
          for(let i=0;i<24;i++) window.pushThinking('Checking motion timing and the alignment of the wheel. '.repeat(16))
          window.pushThinking('确认轮胎位置 A77')
        })
        await expectTail('A77')
        await screenshot('long')
        assert.equal(toggle,!summary)
        assert.equal(initial,summary?null:String(config.display==='expanded'))
        assert.equal(await pane.isVisible(),!summary&&config.display==='expanded')
        if(initial==='true')await heading.tap()
        assert.equal(await pane.isVisible(),false)
        await page.evaluate(()=>window.pushThinking(' · 已确认车轮转速 B90'))
        await expectTail('B90')
        assert.equal(await pane.isVisible(),false)
        await screenshot('collapsed')
        if(!summary)await heading.tap()
        assert.equal(await pane.isVisible(),!summary)
        await page.evaluate(()=>window.pushThinking(
          '\n\n动画使用统一的时间轴，让车轮和脚踏板保持同步。'+
          '\n\n将自行车拆成车架、车轮和脚踏板三组。车架与骑手整体平移，两个车轮各自绕轮心旋转。'+
          '\n\n检查前后轮的半径、接地点及转动方向，避免轮胎在地面上打滑。'+
          '\n\n缩放画布时保留左右留白，确保手机竖屏也能看到完整路线。'+
          '\n\n正在校对最终动画 C91'))
        await expectTail('C91')
        assert.doesNotMatch(await area.innerText(),/PRIVATE_MARKER/)
        assert.equal(await area.locator('[data-response-summary-detail]').count(),0)
        assert.equal(await phase.count(),summary?0:1)
        if(!summary)await pane.getByText(/最终动画 C91/).first().waitFor()
        if(!summary)await page.waitForFunction(()=>{
          const pane=document.querySelector('[data-narrow-thinking] [data-testid=narrow-thinking-steps]')
          return pane && pane.scrollHeight-pane.clientHeight-pane.scrollTop<3
        })
        if(out)await page.waitForTimeout(180)
        await screenshot('expanded')
        await page.evaluate(()=>window.endFixture())
        await page.locator('.ds-assistant-message-main-content').getByText('动画设计已完成。',{exact:true}).waitFor()
        assert.equal(await pane.isVisible(),false)
        assert.match((await heading.innerText()).trim(),/耗时 \d+ 秒/)
        const restOrb=heading.locator('[data-work-orb=working][data-work-paused]')
        assert.equal(await restOrb.evaluate(el=>getComputedStyle(el).animationPlayState),'paused')
        assert.ok(await restOrb.locator('circle').evaluateAll(dots=>{
          const key=dot=>[dot.getAttribute('r'), dot.getAttribute('opacity')].join('/')
          const points=dots.map(dot=>[Number(dot.getAttribute('cx')),Number(dot.getAttribute('cy'))])
          return dots.length===19 && new Set(dots.map(key)).size===1 && points.every(([x,y],i)=>{
            const nearest=Math.min(...points.flatMap(([a,b],j)=>i===j?[]:Math.hypot(a-x,b-y)))
            return Math.abs(nearest-4)<.001
          })
        }),'the stopped dots have uniform radius, opacity and spacing')
        await screenshot('resting')

        await heading.tap()
        assert.equal(await pane.isVisible(),true)
        assert.equal(await phase.getAttribute('aria-expanded'),'false')
        assert.match(await phase.innerText(),/已思考/)
        await phase.tap()
        await pane.getByTestId('narrow-thinking-steps').waitFor()
        assert.deepEqual(errors,[])
        console.log('PASS '+device.name+' '+format)
      }catch(e){failures.push([device.name,format,String(e)]);console.error(...failures.at(-1),e.stack)}
      finally{await page.close()}
    }
    assert.deepEqual(failures,[])
  }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1})
