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
    ])for(const format of ['completions','responses']){
      const config={...device,format,display:device.name==='Android'?'collapsed':'expanded'}
      const page=await browser.newPage({viewport:{width:device.width,height:device.height},locale:'zh-CN',colorScheme:device.phone?'dark':'light',hasTouch:true,isMobile:!!device.phone,
        userAgent:'Mozilla/5.0 ('+device.name+') AppleWebKit/605.1.15'})
      page.setDefaultTimeout(6000)
      const errors=[]
      page.on('pageerror',e=>errors.push(String(e)))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(({name,format,display})=>{
        if(name==='Android'){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=412}
        const model=format==='responses'?'codex/gpt-5.4':'deepseek-v4-pro'
        const ref={connectionId:'other',modelId:model}
        localStorage.setItem('chat-demo:locale','zh-CN')
        localStorage.setItem('chat-demo:thinking-display',display)
        localStorage.setItem('chat-demo:thinking','true')
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:ref,favorites:[ref],manual:{},efforts:{},directory:{other:[{id:model,efforts:['high']}]}}))
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return{ready:true,epoch:'fixture',registry:true,officialKeyReady:true,mode:'official',model:'deepseek-flash',format:'messages'}
          if(req.op==='modelConnections')return{connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
            {id:'other',kind:'custom',label:'Offline fixture',base:'https://fixture.invalid/v1',format,hasKey:true}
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
          const responses=format==='responses'
          const delta=(reasoning,part=0)=>send(responses?
            {type:'response.reasoning_summary_text.delta',output_index:0,item_id:'summary-1',summary_index:part,delta:reasoning}:
            {id,model,choices:[{delta:{reasoning_content:reasoning}}]})
          const finish=text=>{
            if(responses)send({type:'response.completed',response:{id,model,output:[{type:'message',role:'assistant',phase:'final_answer',id:'message',
              content:[{type:'output_text',text}]}]}})
            else send({id,model,choices:[{delta:{content:text}}]},{id,model,choices:[{delta:{},finish_reason:'stop'}]},'[DONE]')
            reply('end')
          }
          setTimeout(()=>{
            reply('response',{status:200,contentType:'text/event-stream'})
            send(responses?{type:'response.created',response:{id,model}}:{id,model,choices:[{delta:{role:'assistant'}}]})
            if(req.purpose==='turnTitle'){finish('动画设计');return}
            if(responses)send({type:'response.reasoning_text.delta',item_id:'summary-1',delta:'PRIVATE_MARKER'})
            window.pushThinking=delta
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
        const header=heading.locator(format==='responses'?'[data-response-public-status]':'[data-testid=turn-thought-preview]')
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
        await heading.waitFor()
        const waitingEnabled=await heading.isEnabled()
        const phase=area.locator('[data-narrow-thinking] > button')
        assert.equal(await phase.count(),1)
        assert.equal(await phase.getAttribute('aria-expanded'),'true')
        if(config.display==='expanded')await pane.locator('[data-thinking-waiting]').waitFor()
        await page.evaluate(()=>window.pushThinking('正在规划车轮转速。'))
        await header.filter({hasText:'正在规划车轮转速。'}).waitFor()
        if(out)await screenshot('first')
        const initial=await heading.getAttribute('aria-expanded')
        const toggle=await heading.isEnabled()
        await page.evaluate(()=>{
          // Same part and no line breaks: exceed both old prefix limits.
          for(let i=0;i<24;i++) window.pushThinking('Checking motion timing and the alignment of the wheel. '.repeat(16))
          window.pushThinking('确认轮胎位置 A77')
        })
        await page.waitForTimeout(250)
        await screenshot('long')
        console.log(device.name,format,{waitingEnabled,initial,toggle,firstTail:(await header.textContent()).slice(-8)})
        await expectTail('A77')
        assert.equal(waitingEnabled,true)
        assert.equal(toggle,true)
        assert.equal(initial,String(config.display==='expanded'))
        assert.equal(await pane.isVisible(),config.display==='expanded')
        if(initial==='true')await heading.tap()
        assert.equal(await pane.isVisible(),false)
        await page.evaluate(()=>window.pushThinking(' · 已确认车轮转速 B90'))
        await expectTail('B90')
        assert.equal(await pane.isVisible(),false)
        await screenshot('collapsed')
        await heading.tap()
        assert.equal(await pane.isVisible(),true)
        await page.evaluate(()=>window.pushThinking(
          '\n\n动画使用统一的时间轴，让车轮和脚踏板保持同步。'+
          '\n\n将自行车拆成车架、车轮和脚踏板三组。车架与骑手整体平移，两个车轮各自绕轮心旋转。'+
          '\n\n检查前后轮的半径、接地点及转动方向，避免轮胎在地面上打滑。'+
          '\n\n缩放画布时保留左右留白，确保手机竖屏也能看到完整路线。'+
          '\n\n正在校对最终动画 C91'))
        await expectTail('C91')
        await pane.getByText(/最终动画 C91/).first().waitFor()
        assert.equal(await area.locator('[data-narrow-thinking]').count(),1)
        assert.doesNotMatch(await area.innerText(),/PRIVATE_MARKER/)
        if(format==='responses'){
          assert.match(await phase.innerText(),/思考摘要/)
          await area.locator('[data-response-summary-detail]').filter({hasText:'C91'}).waitFor()
        }
        await page.waitForFunction(()=>{
          const pane=document.querySelector('[data-narrow-thinking] [data-testid=narrow-thinking-steps]')
          return pane && pane.scrollHeight-pane.clientHeight-pane.scrollTop<3
        })
        if(out)await page.waitForTimeout(180)
        await screenshot('expanded')
        if(format==='responses'){
          await page.evaluate(()=>{
            for(let i=1;i<20;i++)window.pushThinking('核对下一帧 '+i,i)
            window.pushThinking('旧的内容',2)
          })
          await expectTail('19')
        }
        await page.evaluate(()=>window.endFixture())
        await page.locator('.ds-assistant-message-main-content').getByText('动画设计已完成。',{exact:true}).waitFor()
        assert.equal(await pane.isVisible(),false)
        await heading.tap()
        assert.equal(await pane.isVisible(),true)
        assert.equal(await phase.getAttribute('aria-expanded'),'false')
        assert.match(await phase.innerText(),/已思考/)
        await phase.tap()
        await pane.getByTestId('narrow-thinking-steps').waitFor()
        assert.deepEqual(errors,[])
        console.log('PASS '+device.name+' '+format)
      }catch(e){failures.push([device.name,format,String(e)]);console.error(...failures.at(-1))}
      finally{await page.close()}
    }
    assert.deepEqual(failures,[])
  }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1})
