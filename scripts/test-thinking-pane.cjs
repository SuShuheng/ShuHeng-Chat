const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const http=require('node:http'), path=require('node:path'), fs=require('node:fs')
const [assetDir, executablePath, out]=process.argv.slice(2)
const root=path.resolve(assetDir)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'}
const server=http.createServer((req,res)=>{
  try {
    const pathname=new URL(req.url,'http://localhost').pathname
    const p=path.resolve(root,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)))
    if(!p.startsWith(root+path.sep)||!fs.statSync(p).isFile())return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':mime[path.extname(p)]||'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  }catch{return res.writeHead(404).end()}
})
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath, headless:true, args:['--disable-background-networking'] })
  try {
    for (const size of [{width:390,height:844,mobile:true},{width:844,height:390,mobile:true},{width:1024,height:768,mobile:false},{width:768,height:1024,mobile:false}]) {
      const userAgent = size.mobile ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' :
        'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
      const page = await browser.newPage({viewport:{width:size.width,height:size.height},userAgent,locale:'zh-CN',hasTouch:true,isMobile:size.mobile})
      const errors=[]
      page.on('pageerror', e => errors.push(String(e)))
      await page.route('**/*', r => r.request().url().startsWith(origin+'/') ? r.continue() : r.abort())
      await installTurnTitleFixture(page)
      await page.addInitScript(() => {
        localStorage.setItem('chat-demo:thinking','true')
        localStorage.setItem('chat-demo:locale','zh-CN')
        const enc = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
        window.webkit={messageHandlers:{seekDeck:{postMessage:async m=>{
          if(m.op==='status') return {ready:true,officialKeyReady:true,epoch:'test',mode:'official',model:'deepseek-v4-pro',format:'messages'}
          if(m.op==='location') return {status:'denied'}
          if(m.op!=='request') return true
          const {id}=m
          const emit = events => window.seekDeckReceive({type:'data',id,data:enc(events.map(ev=>'data: '+JSON.stringify(ev)+'\n\n').join(''))})
          window.extendThought = (tail='实时追加的最后一句') => emit([{type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'\n\n'+tail}}])
          window.endThought = () => emit([{type:'content_block_stop',index:0}])
          window.startSearch = () => emit([
            {type:'content_block_start',index:2,content_block:{type:'server_tool_use',id:'qa-search',
              name:'deepseek_web_search',kind:'search',input:{action:'search',queries:['航班时刻']}}},
            {type:'content_block_stop',index:2},
          ])
          window.finishSearch = () => emit([
            {type:'content_block_start',index:3,content_block:{type:'web_search_tool_result',
              tool_use_id:'qa-search',kind:'search',content:[]}},
            {type:'content_block_stop',index:3},
          ])

          window.thinkAgain = (index, text) => emit([
            {type:'content_block_start',index,content_block:{type:'thinking',thinking:''}},
            {type:'content_block_delta',index,delta:{type:'thinking_delta',thinking:text}},
          ])
          window.nextPhase = phase => emit([phase==='tool'
            ? {type:'content_block_start',index:2,content_block:{type:'tool_use',id:'one',name:'shuheng_image',input:{}}}
            : {type:'content_block_start',index:4,content_block:{type:'text',text:''}}])
          window.writeFinal = () => emit([
            {type:'content_block_start',index:4,content_block:{type:'text',text:''}},
            {type:'content_block_delta',index:4,delta:{type:'text_delta',text:'正式回答'}},
          ])
          window.finishReply = () => {
            emit([
              {type:'content_block_stop',index:4},
              {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null}},
              {type:'message_stop'},
            ])
            window.seekDeckReceive({type:'end',id})
          }
          setTimeout(() => {
            window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
            emit([
              {type:'message_start',message:{id:'qa',model:'deepseek-v4-pro'}},
              {type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}},
            ])
            window.beginThought = () => emit([
              {type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:
                Array.from({length:25},(_,i)=>'第 '+i+' 行思考内容').join('\n\n')+'\n\n当前最新一句'}},
            ])
          }, 30)
          return true
        }}}}
      })
      await page.goto(origin)
      assert.equal(await page.getByText('内容由 AI 生成，请仔细甄别',{exact:true}).count(),0)
      const input=page.locator('textarea:visible').first()
      await input.fill('测试思考交互')
      await input.press('Enter')
      const whole=page.locator('[data-turn-process] > button')
      const phases=page.locator('[data-narrow-thinking] > button')
      const thinking=phases.first()
      const steps=page.getByTestId('narrow-thinking-steps').first()
      await page.waitForFunction(()=>!!window.beginThought)
      await page.locator('[data-turn-connecting]').waitFor()
      assert.equal(await whole.count(),0,'an empty provider event is not a first token')
      await page.evaluate(()=>window.beginThought())
      await steps.getByText('当前最新一句').waitFor()
      assert.equal(await page.locator('[data-turn-connecting]').count(),0)
      assert.equal(await whole.getAttribute('aria-expanded'),'true')
      assert.equal(await phases.count(),1)
      assert.equal(await thinking.getAttribute('aria-expanded'),'true')
      await whole.tap()
      assert.equal(await steps.isVisible(),false)
      await whole.tap()
      await steps.getByText('当前最新一句').waitFor()
      const headerPreview=whole.getByTestId('turn-thought-preview')
      await headerPreview.getByText('当前最新一句',{exact:true}).waitFor()
      assert.equal(await whole.getAttribute('aria-expanded'),'true')
      assert.equal(await thinking.getAttribute('aria-expanded'),'true')
      assert(await steps.evaluate(el=>el.scrollHeight > el.clientHeight))
      assert(await steps.evaluate(el => {
        const area = el.parentElement, style = getComputedStyle(area)
        return area.getBoundingClientRect().height + parseFloat(style.marginBottom) <=
          window.visualViewport.height * 0.35 + 1 && getComputedStyle(el).overflowY === 'auto'
      }))
      assert(await steps.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 3),
        'newest lines are at the visible bottom by default')
      assert(await steps.evaluate(el => el.innerText.indexOf('第 0 行') < el.innerText.indexOf('当前最新一句')))
      await steps.evaluate(el=>{el.scrollTop=25})
      await page.waitForFunction(()=> {
        const el=document.querySelector('[data-testid=narrow-thinking-steps]')
        return el && el.scrollHeight-el.scrollTop-el.clientHeight<3
      })
      if(out && [390,1024].includes(size.width)) await page.screenshot({
        path:path.join(out,(size.mobile?'iPhone':'iPad')+'-Provider-Thinking-Details.png')})
      const state = () => steps.evaluate(el => ({
        top:el.scrollTop,gap:el.scrollHeight-el.scrollTop-el.clientHeight,
        ancestors:(()=>{const a=[];for(let p=el.parentElement;p;p=p.parentElement)a.push(p.scrollTop);return a})(),
      }))
      if(size.width === 844) await steps.focus()
      const outerBefore = (await state()).ancestors
      const box = await steps.boundingBox()
      if (size.width === 390) {
        const cdp = await page.context().newCDPSession(page)
        const x = box.x + box.width * 0.45
        const y = box.y + 18
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
        for (let offset=12;offset<=60;offset+=12) {
          await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+offset}]})
          await page.waitForTimeout(30)
        }
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        await cdp.detach()
      } else if (size.width === 844) {
        await page.keyboard.press('PageUp')
      } else if (size.width === 1024) {
        await page.mouse.move(box.x + box.width / 2,box.y + box.height / 2)
        await page.mouse.wheel(0,-90)
      } else {
        // Browser-provided overlay scrollbars aren't physical on this headless
        // runner; exercise pointer intent followed by the resulting scroll.
        await steps.evaluate(el=>{
          const rect=el.getBoundingClientRect()
          el.dispatchEvent(new PointerEvent('pointerdown',{pointerId:83,pointerType:'mouse',clientX:rect.right-2,button:0}))
          el.scrollTop -= 90
          requestAnimationFrame(()=>window.dispatchEvent(new PointerEvent('pointerup',{pointerId:83})))
        })
      }
      await page.waitForFunction(()=> {
        const el=document.querySelector('[data-testid=narrow-thinking-steps]')
        return el && el.scrollHeight-el.scrollTop-el.clientHeight>12
      })
      assert.deepEqual((await state()).ancestors,outerBefore,'manual inner scroll must not move outer chat')
      await page.waitForTimeout(3200)
      assert((await state()).gap>12,'manual pause is retained before five seconds')
      await page.evaluate(()=>window.extendThought('用户阅读时的新增思考'))
      await steps.getByText('用户阅读时的新增思考').waitFor()
      await headerPreview.getByText('用户阅读时的新增思考',{exact:true}).waitFor()
      assert((await state()).gap>12,'live data does not force the pane down during manual pause')
      await page.waitForFunction(()=> {
        const el=document.querySelector('[data-testid=narrow-thinking-steps]')
        return el && el.scrollHeight-el.scrollTop-el.clientHeight<3
      },null,{timeout:3200})
      if(size.width === 844) {
        await page.keyboard.press('Home')
        await page.waitForTimeout(3000)
        await page.keyboard.press('ArrowDown')
        await page.waitForTimeout(2400)
        assert((await state()).gap>12,'another actual scroll renews the earlier deadline')
        await page.keyboard.press('End')
        assert((await state()).gap<3,'manual return to bottom immediately resumes following')
      }
      assert.equal(await page.getByText('内容由 AI 生成，请仔细甄别',{exact:true}).count(),0)
      await thinking.click()
      assert.equal(await thinking.getAttribute('aria-expanded'),'false')
      assert.equal(await steps.isVisible(),false)
      const summary=thinking.getByTestId('thinking-preview')
      await summary.getByText('用户阅读时的新增思考…',{exact:true}).waitFor()
      assert.match(await thinking.innerText(),/\d+ 秒/)
      const before=await thinking.innerText()
      await page.waitForFunction(text=>document.querySelector('[aria-expanded="false"][aria-controls]')?.textContent!==text,before)
      await page.evaluate(()=>window.extendThought())
      await summary.getByText('实时追加的最后一句…',{exact:true}).waitFor()
      await thinking.click()
      assert(await steps.isVisible())
      assert((await state()).gap<3,'manually reopening while thinking starts from the newest line')
      await page.evaluate(()=>window.endThought())
      await page.waitForFunction(()=>document.querySelector('[data-narrow-thinking] > button').getAttribute('aria-expanded')==='false')
      assert.equal(await whole.getAttribute('aria-expanded'),'true','a narrow thought closes independently')
      assert.equal(await steps.isVisible(),false)
      assert.equal(await page.getByText('正式回答',{exact:true}).count(),0)
      const toolStartedAt = Date.now()
      await page.evaluate(()=>window.startSearch())
      const seconds = async () => {
        const match = (await whole.innerText()).match(/(\d+)\s*秒/)
        assert(match,'the broad timer is visible')
        return Number(match[1])
      }
      const assertCompact = async () => {
        assert.equal(await whole.innerText(),'正在搜索网页')
        assert.equal(await whole.locator('[data-work-orb=working]').count(),1)
        assert.ok(await whole.evaluate(el=>{
          const icon=el.querySelector('[data-work-orb]').getBoundingClientRect()
          const status=el.querySelector('[data-turn-live-state]').getBoundingClientRect()
          return status.left-icon.right>=0 && status.left-icon.right<12
        }),'the status starts right next to the orb')
      }
      await whole.locator('[data-turn-live-state]').getByText('正在搜索网页',{exact:true}).waitFor()
      assert.equal(await headerPreview.count(),0,'expanded search replaces the previous thought')
      if(out && [390,1024].includes(size.width)) await page.screenshot({
        path:path.join(out,(size.mobile?'iPhone':'iPad')+'-Search-Expanded.png')})
      await assertCompact()
      await page.waitForTimeout(1100) // fixture tool remains pending
      await whole.click()
      await whole.locator('[data-turn-live-state]').getByText('正在搜索网页',{exact:true}).waitFor()
      await assertCompact()
      await page.waitForTimeout(1100)
      const waitedSeconds = Math.floor((Date.now()-toolStartedAt)/1000)
      if(out && [390,1024].includes(size.width)) await page.screenshot({
        path:path.join(out,(size.mobile?'iPhone':'iPad')+'-Thinking-Tool-Wait.png')})
      assert.equal(await headerPreview.count(),0,'collapsed search replaces the previous thought')
      assert(await whole.locator('[data-turn-live-state]').evaluate(el=>el.clientWidth>0&&el.parentElement.scrollWidth<=el.parentElement.clientWidth+1))
      await page.evaluate(()=>window.finishSearch())
      await whole.locator('[data-turn-live-state]').waitFor({state:'hidden'})
      await whole.click()
      const firstPhaseTitle=await thinking.innerText()
      assert.match(firstPhaseTitle,/已思考 \d+ 秒/)
      await page.evaluate(()=>window.thinkAgain(5,'比对查询结果。\n第二段最新进展'))
      await headerPreview.getByText('第二段最新进展',{exact:true}).waitFor()
      assert.equal(await phases.count(),2)
      assert.equal(await phases.nth(1).getAttribute('aria-expanded'),'true')
      assert.equal(await thinking.getAttribute('aria-expanded'),'false')
      assert.equal(await thinking.innerText(),firstPhaseTitle)
      // The bridge can start a new phase without a preceding stop. The earlier
      // clock closes at that boundary, not after the following tool or answer.
      await page.evaluate(()=>window.thinkAgain(6,'检查时间范围。\n最后核对出发时刻'))
      await headerPreview.getByText('最后核对出发时刻',{exact:true}).waitFor()
      assert.equal(await phases.count(),3)
      assert.equal(await phases.nth(1).getAttribute('aria-expanded'),'false')
      assert.match(await phases.nth(1).innerText(),/已思考 1 秒/)
      assert.equal(await phases.last().getAttribute('aria-expanded'),'true')
      assert.equal(await whole.locator('[data-thinking-brain]').count(),0)
      assert.equal(await page.locator('[data-response-public-status]').count(),0)
      assert.equal(await page.locator('[data-response-summary-detail]').count(),0)
      if(out && [390,1024].includes(size.width)) {
        await page.waitForTimeout(240)
        await page.screenshot({path:path.join(out,(size.mobile?'iPhone':'iPad')+'-Thinking-Phases.png')})
      }
      await page.evaluate(()=>window.writeFinal())
      const completed=whole
      await page.waitForFunction(()=>document.querySelector('[data-turn-process] > button')?.getAttribute('aria-expanded')==='false')
      assert.equal(await completed.getAttribute('aria-expanded'),'false','fold on first token while response is still streaming')
      await page.getByText('正式回答',{exact:true}).waitFor()
      const finalSeconds=await seconds()
      assert(finalSeconds>=waitedSeconds,'final duration includes the whole tool wait')
      assert.match(await completed.innerText(),/^耗时 \d+ 秒$/)
      assert.equal(await completed.locator('[data-work-orb=working]').evaluate(el=>getComputedStyle(el).animationPlayState),'paused')

      if(size.width===390) {
        await page.waitForTimeout(1200)
        assert.equal(await seconds(),finalSeconds,'the timer freezes while the answer is still streaming')
      }
      assert.equal(await headerPreview.count(),0,'finished work does not show the live preview')
      assert.equal(await steps.isVisible(),false)
      if(out && [390,1024].includes(size.width)) await page.screenshot({
        path:path.join(out,(size.mobile?'iPhone':'iPad')+'-Thinking-Collapsed.png')})
      await page.evaluate(()=>window.finishReply())
      await completed.click()
      assert.equal(await phases.count(),3)
      assert.deepEqual(await phases.evaluateAll(list=>list.map(e=>e.getAttribute('aria-expanded'))),['false','false','false'])
      assert.equal(await phases.nth(1).innerText(),'已思考 1 秒')
      assert.equal(await thinking.innerText(),firstPhaseTitle)
      if(out && [390,1024].includes(size.width)) await page.screenshot({
        path:path.join(out,(size.mobile?'iPhone':'iPad')+'-Thinking-Phases-Done.png')})
      assert.equal(await headerPreview.count(),0,'finished work does not show the live preview')
      assert.equal(await steps.isVisible(),false)
      await thinking.click()
      await steps.getByText('实时追加的最后一句').waitFor()
      assert.equal(await summary.count(),0)
      await steps.evaluate(el=>{el.scrollTop=25})
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      assert.equal(await steps.evaluate(el=>el.scrollTop),25,'completed details remain freely scrollable')
      if (size.width === 1024) {
        // A restored WebDAV/archive record stores elapsedSeconds only. Adjacent
        // phases must stay independent after a cold start, without tool separators.
        const restoredID=await page.evaluate(async()=>{
          const db=await new Promise((resolve,reject)=>{
            const req=indexedDB.open('chat-demo')
            req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)
          })
          try {
            const tx=db.transaction('sessions','readwrite')
            const store=tx.objectStore('sessions')
            const session=await new Promise((resolve,reject)=>{
              const req=store.getAll()
              req.onsuccess=()=>resolve(req.result[0]);req.onerror=()=>reject(req.error)
            })
            const answer=session.messages.find(m=>m.role==='assistant')
            let count=0
            answer.blocks=answer.blocks.map(b=>b.type==='thinking'
              ? {type:'thinking',thinking:b.thinking,elapsedSeconds:++count} : b)
            if(count!==3||answer.status!=='done')throw Error('unexpected saved phase count/status')
            store.put(session)
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)})
            return session.id
          } finally {db.close()}
        })
        await page.reload()
        await page.locator('[data-glass-tab=history]').click()
        await page.locator('[data-session-id="'+restoredID+'"]').click()
        assert.equal(await headerPreview.count(),0,'finished work does not show the live preview')
        await whole.click()
        assert.deepEqual(await phases.allInnerTexts(),['已思考 1 秒','已思考 2 秒','已思考 3 秒'])
        await phases.nth(1).click()
        await page.getByTestId('narrow-thinking-steps').nth(1).getByText(/第二段最新进展/).waitFor()
        assert.equal(await phases.last().getAttribute('aria-expanded'),'false')
      }
      // Use the real Settings screen and relaunch to prove storage, not just
      // an in-memory CSS/UI toggle. One size suffices for this state flow.
      if (size.width === 390) {
        await page.locator('[data-glass-tab=settings]').click()
        await page.locator('[data-section=conversation]').click()
        const advanced = page.getByTestId('conversation-advanced')
        await advanced.getByText('高级',{exact:true}).click()
        const preference = advanced.getByRole('combobox',{name:'思考时默认显示'})
        assert.equal(await preference.inputValue(),'expanded')
        await preference.selectOption('collapsed')
        assert.equal(await page.evaluate(()=>localStorage.getItem('chat-demo:thinking-display')),'collapsed')
        await page.reload()
        await input.fill('测试按设置默认收起')
        await input.press('Enter')
        await page.waitForFunction(()=>!!window.beginThought)
        await page.evaluate(()=>window.beginThought())
        await whole.last().getByTestId('turn-thought-preview').getByText('当前最新一句',{exact:true}).waitFor()
        assert.equal(await whole.last().getAttribute('aria-expanded'),'false')
        await whole.last().click()
        await page.getByTestId('narrow-thinking-steps').last().getByText('当前最新一句').waitFor()
        await page.evaluate(()=>{window.endThought();window.writeFinal()})
        await page.waitForFunction(()=>{
          const last = Array.from(document.querySelectorAll('[data-testid=thinking-steps]')).at(-1)
          return last?.hidden && last.previousElementSibling?.textContent.includes('耗时')
        })
        await page.evaluate(()=>window.finishReply())
        await page.getByText('正式回答',{exact:true}).last().waitFor()
      }
      assert.deepEqual(errors,[])
      await page.close()
      console.log('PASS '+size.width+'x'+size.height+': default follow, manual scroll pause, 5-second resume, live tail, phase clocks, independent collapse, and finished free scroll')
    }
  } finally {
    await browser.close()
    server.close()
  }
})().catch(e => {console.error(e);server.close();process.exitCode=1})
