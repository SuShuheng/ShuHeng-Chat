const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath, out] = process.argv.slice(2)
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
 const browser=await chromium.launch({executablePath,headless:true})
 try{
  for(const [platform,width,height,theme] of [
    ['iphone',390,844,'light'], ['ipad',1024,768,'dark'], ['android',360,800,'dark'],
    ['iphone',390,844,'dark'], ['ipad',834,1194,'light'], ['android',320,640,'light'],
  ]) {
    const android=platform==='android'
    const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',hasTouch:true,isMobile:true,
      colorScheme:theme, reducedMotion:width===320?'reduce':'no-preference',
      userAgent:android?'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36':
        'Mozilla/5.0 ('+(platform==='iphone'?'iPhone':'iPad')+'; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15'})
    page.setDefaultTimeout(5000)
    const errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
    await installTurnTitleFixture(page,'西湖周末漫游')
    await page.addInitScript(({android,width})=>{
      window.seekDeckAndroid=android
      if(width===320 || width===360) {
        localStorage.setItem('chat-demo:custom-deepseek-search',String(width===360))
        localStorage.setItem('chat-demo:search',String(width===360))
      }
      localStorage.setItem('chat-demo:locale','zh-CN')
      const binding={connectionId:'magpie',modelId:'GPT-5.4'}
      const other={connectionId:'magpie',modelId:'GPT-5.4 mini'}
      const favorites=[binding,other,...['Kimi K3','DeepSeek V4 Pro','Claude Sonnet','Gemini Flash'].map(modelId=>({connectionId:'magpie',modelId}))]
      localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:binding,
        favorites,directory:{magpie:favorites.map(it=>({id:it.modelId,efforts:['low','medium','high']}))},
        manual:{},efforts:Object.fromEntries(favorites.map((it,index)=>[JSON.stringify([it.connectionId,it.modelId]),{ordinary:index%2?'medium':'high'}]))}))
      window.seen=[]
      window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
        if(req.op==='status')return{ready:true,officialKeyReady:true,registry:true,attachmentSources:true,mode:'official',model:'deepseek-flash',format:'messages',epoch:'demo'}
        if(req.op==='modelConnections')return{legacy:binding,connections:[
          {id:'deepseek',kind:'official',label:'DeepSeek',format:'messages',hasKey:true,base:'https://deepseek.example'},
          {id:'magpie',kind:'magpie',label:'Magpie',format:'completions',hasKey:true,base:'https://magpie.example'}]}
        if(req.op==='location')return{status:'denied'}
        if(req.op!=='request')return true
        const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
        window.seen.push(body)
        const emit = (delta,last=false)=>{
          const events=[{model:other.modelId,choices:[{delta,finish_reason:last?'stop':null}]}]
          const json=events.map(ev=>'data: '+JSON.stringify(ev)+'\n\n').join('')+(last?'data: [DONE]\n\n':'')
          const data=btoa(String.fromCharCode(...new TextEncoder().encode(json)))
          window.seekDeckReceive({id:req.id,type:'data',data})
          if(last)window.seekDeckReceive({id:req.id,type:'end'})
        }
        setTimeout(()=>{
          window.seekDeckReceive({id:req.id,type:'response',status:200,contentType:'text/event-stream'})
          emit({content:'建议把第一天留给湖边。'})
          // Allow the test to finish the stream only after headers and the first chunk.
          window.finishGlassTurn=()=>emit({content:'\n\n- **上午**：沿苏堤散步，途中可以停下来拍照。\n- **下午**：在曲院风荷附近喝茶，等傍晚的光。'},true)
        },50)
        return true
      }}}}
    },{android,width})
    const shot=async name=>{
      if(!out)return
      await page.waitForTimeout(450)
      await page.screenshot({path:path.join(out,[platform,theme,name].join('-')+'.png')})
    }
    const tab=async id=>{
      await page.locator('[data-glass-tab="'+id+'"]').click()
      if(id==='history' && platform==='ipad') await page.locator('[data-tablet-history]').waitFor()
      else await page.locator('[data-pane-frame][data-page="'+id+'"]').waitFor()
      const metrics=await page.evaluate(()=>{
        const dock=document.querySelector('.glass-dock').getBoundingClientRect()
        const stage=document.querySelector('.glass-stage').getBoundingClientRect()
        return [dock.top>=stage.bottom-.5,dock.bottom<=innerHeight+.5,document.documentElement.scrollWidth<=innerWidth]
      })
      assert.deepEqual(metrics,[true,true,true],platform+' dock / overflow')
    }
    try{
      await page.goto(origin)
      const textarea=page.locator('textarea').first()
      await page.locator('[data-model-effort]').filter({hasText:'GPT-5.4'}).waitFor()
      await shot('welcome')
      if(platform==='iphone'){
        await page.setViewportSize({width:height,height:width})
        const css=await page.addStyleTag({content:'.glass-files,.glass-popover{--popup-left:max(8px,64px)!important;--popup-right:max(8px,64px)!important}'})
        for(const [trigger,selector] of [['.glass-add button','.glass-files'],['[data-model-effort]','[data-choice-menu]']]){
          await page.locator(trigger).first().click()
          await page.locator(selector).waitFor()
          await page.waitForTimeout(250)
          const rect=await page.locator(selector).boundingBox()
          assert(rect.x>=64 && rect.x+rect.width<=height-64 && rect.y>=0 && rect.y+rect.height<=width, JSON.stringify(rect))
          await page.keyboard.press('Escape')
        }
        await css.evaluate(node=>node.remove())
        await page.setViewportSize({width,height})
      }
      const back=()=>page.evaluate(()=>!document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true})))
      const popup=async selector=>{
        const box=await page.locator(selector).boundingBox()
        assert(box && box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=height, selector+' '+JSON.stringify(box))
      }
      const files=page.locator('.glass-add button').first()
      if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='20px')
      await files.click()
      await page.getByRole('menuitem').first().waitFor()
      assert.equal(await page.getByRole('menuitem').count(),3)
      await popup('.glass-files')
      await shot('files')
      if(android)assert.equal(await back(),true)
      else await page.keyboard.press('Escape')
      await page.locator('.glass-files').waitFor({state:'detached'})
      for(const selector of ['.glass-files','[data-choice-menu]','#glass-commands']){
        if(selector==='#glass-commands')await textarea.fill('/')
        else await (selector==='.glass-files'?files:page.locator('[data-model-effort]')).click()
        await page.locator(selector).waitFor()
        await popup(selector)
        await page.locator('[data-glass-tab=history]').evaluate(button=>button.click())
        await page.locator(selector).waitFor({state:'detached'})
        await tab('chat')
      }
      await textarea.fill('')
      await textarea.fill('/')
      await page.locator('#glass-image').waitFor()
      await page.locator('[data-model-effort]').click()
      await page.locator('[data-choice-menu]').waitFor()
      assert.equal(await page.locator('#glass-image').count(),0,'composer popups are exclusive')
      await page.keyboard.press('Escape')
      await textarea.fill('')
      await textarea.dispatchEvent('compositionstart')
      await textarea.fill('/image')
      assert.equal(await page.locator('#glass-commands').count(),0)
      await textarea.dispatchEvent('compositionend')
      assert.equal(await page.evaluate(()=>window.seen.length),0)
      await textarea.fill('')
      await textarea.fill('/')
      await shot('command')
      await popup('#glass-commands')
      await page.locator('#glass-image').click()
      assert.equal(await textarea.inputValue(),'')
      await page.locator('[data-glass-composer] [data-image-command]').waitFor()
      await textarea.press('Backspace')
      await textarea.fill('/images')
      assert.equal(await page.locator('[data-image-command]').count(),0)
      await textarea.fill('/image 一只橘猫')
      assert.equal(await textarea.inputValue(),'一只橘猫')
      await textarea.fill('')
      await textarea.press('Backspace')
      await textarea.fill('周末去杭州，想慢慢逛西湖，怎么安排？')
      await shot('closed')
      await page.locator('[data-model-effort]').click()
      await shot('model')
      await popup('[data-choice-menu]')
      const picker=page.locator('[data-choice-menu]')
      const rows=picker.locator('[data-choice-row]')
      const filter=picker.getByRole('searchbox')
      assert.equal(await rows.count(),6)
      await filter.fill('无此模型')
      assert.equal(await rows.count(),0)
      await filter.fill('4 MiNi')
      assert.equal(await rows.count(),1)
      const levels=picker.locator('[data-effort-panel]')
      const savedModel=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('chat-demo:model-catalog-v1')).defaultRef)
      const original=await savedModel()
      await filter.press('ArrowDown')
      await page.keyboard.press('ArrowRight')
      await levels.waitFor()
      await page.keyboard.press('Escape')
      await filter.waitFor()
      assert.deepEqual(await savedModel(),original,'ArrowRight then Escape must not switch models')
      await filter.fill('')
      assert.equal(await rows.count(),6)
      assert.equal(await rows.first().getAttribute('aria-pressed'),'true')
      if(platform==='ipad'){
        await rows.nth(1).hover()
        await levels.waitFor()
        assert.deepEqual(await savedModel(),original,'preview must not switch models')
      }
      await rows.filter({hasText:'4 mini'}).click()
      assert.deepEqual(await savedModel(),{connectionId:'magpie',modelId:'GPT-5.4 mini'})
      await levels.waitFor()
      // Measure final panel geometry, not a transient frame of its entrance animation.
      await levels.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
      await shot('effort')
      await popup('[data-effort-panel]')
      const check=levels.locator('[data-level][aria-pressed=true]')
      assert.equal(await check.getAttribute('data-level'),'medium')
      const effortBounds=await levels.boundingBox()
      if(platform==='ipad'){
        const main=await picker.locator('[data-model-panel]').boundingBox()
        assert(main.x+main.width<=effortBounds.x)
        assert(Math.abs(main.y+main.height-effortBounds.y-effortBounds.height)<1)
        assert.equal(await rows.filter({hasText:'4 mini'}).getAttribute('aria-pressed'),'true')
      }else assert.equal(await rows.count(),0)
      if(android)assert.equal(await back(),true)
      else await page.keyboard.press('Escape')
      await filter.waitFor()
      await filter.fill('4 mini')
      await filter.press('ArrowDown')
      await page.keyboard.press('ArrowRight')
      await levels.waitFor()
      await levels.locator('[data-level=high]').click()
      await page.locator('[data-glass-actions] button').last().click()
      await page.waitForFunction(()=>typeof window.finishGlassTurn==='function')
      const payload=await page.evaluate(()=>window.seen[0])
      assert.equal(payload.model,'GPT-5.4 mini')
      assert.equal(payload.reasoning_effort,'high')
      assert.equal(payload.tools?.some(t=>(t.function?.name??t.name)==='shuheng_web_search'),width!==320)
      assert.equal(await page.evaluate(()=>window.seen.length),1,'no pre-search or extra requests')
      await textarea.fill('第二天呢？')
      await tab('history')
      await shot('history')
      await page.evaluate(()=>window.finishGlassTurn())
      await tab('chat')
      await page.getByText('上午',{exact:true}).first().waitFor()
      assert.equal(await textarea.inputValue(),'第二天呢？')
      await shot('chat')
      await page.locator('[data-model-effort]').click()
      assert.equal(await rows.count(),0)
      await picker.getByText('本次对话已锁定模型',{exact:true}).waitFor()
      assert.equal(await check.getAttribute('data-level'),'high')
      await shot('locked')
      await page.keyboard.press('Escape')
      await tab('tree')
      await page.locator('[data-branch-node]').first().waitFor()
      await shot('tree')
      await tab('settings')
      assert.equal(await page.locator('[data-glass-controls]').count(),platform==='ipad'?1:0)
      await shot('settings')
      await page.locator('[data-section=tools]').click()
      const enabled=page.getByTestId('search-enabled-group')
      await enabled.locator('summary').click()
      assert.deepEqual(await enabled.getByRole('switch').evaluateAll(els=>els.map(el=>el.checked)),[width!==320,width!==320])
      await shot('tools')
      if(platform!=='ipad')await page.locator('[data-settings-category-back]').click()
      await page.locator('[data-section=conversation]').click()
      await page.locator('[data-testid=conversation-model] > summary').click()
      await shot('detail')
      if(android){
        assert.equal(await back(),true)
        await page.locator('[data-section=conversation]').waitFor()
        assert.equal(await back(),true)
        await page.locator('[data-page=chat]').waitFor()
      }else await tab('chat')
      assert.equal(await textarea.inputValue(),'第二天呢？')
      assert.equal(await page.evaluate(()=>window.seen.length),1)
      await require('./test-page-zoom.cjs').testPageZoom({page,platform,width,height,tab,shot})
      assert.deepEqual(errors,[])
      console.log(platform,width,height,theme,'passed')
    }catch(e){
      await shot('failure')
      console.log(await page.locator('body').innerText())
      throw e
    } finally {await page.close()}
  }
 } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>server.close())
