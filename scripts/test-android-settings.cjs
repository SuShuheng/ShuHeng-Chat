const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')
const [root,executablePath,out]=process.argv.slice(2)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'}
const server=http.createServer((req,res)=>{
  try {
    const u=new URL(req.url,'http://localhost')
    const p=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)))
    if(!p.startsWith(path.resolve(root)+path.sep)||!fs.statSync(p).isFile())return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':mime[path.extname(p)]||'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  }catch{res.writeHead(404).end()}
})
;(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  let browser
  try{
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']})
    fs.mkdirSync(out,{recursive:true})
    for(const f of [
      {name:'android-phone',width:393,height:851,device:393,compact:true,android:true},
      {name:'android-landscape',width:851,height:393,device:393,compact:true,android:true},
      {name:'android-tablet',width:1130,height:800,device:800,compact:false,android:true,dark:true},
      {name:'iphone',width:390,height:844,compact:true},
      {name:'ipad',width:1024,height:768,compact:false},
    ]){
      const {width,height,android}=f
      const userAgent=android?'Mozilla/5.0 (Linux; Android 13; WebView test) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36':
        ('Mozilla/5.0 ('+(f.compact?'iPhone':'iPad')+') AppleWebKit/605.1.15 Mobile/15E148')
      const page=await browser.newPage({viewport:{width,height},hasTouch:true,userAgent,locale:'zh-CN',colorScheme:f.dark?'dark':'light'})
      const errors=[];page.on('pageerror',e=>errors.push(String(e)))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(({android,device})=>{
        const connections=[
          {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
          {id:'magpie',kind:'magpie',label:'Magpie',base:'https://example.invalid/v1',format:'completions',hasKey:true},
        ]
        localStorage.setItem('chat-demo:locale','zh-CN')
        const b={connectionId:'magpie',modelId:'example-a',label:'示例模型 A'}, c={connectionId:'magpie',modelId:'example-b',label:'示例模型 B'}
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({directory:{},manual:{magpie:[{id:'example-a',label:'示例模型 A'},{id:'example-b',label:'示例模型 B'}]},known:{},favorites:[b,c],defaultRef:b,efforts:{},overrides:{}}))
        if(android){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=device}
        window.webkit={messageHandlers:{seekDeck:{postMessage:async m=>{
          if(m.op==='status') return {ready:true,registry:true,officialKeyReady:true,epoch:'qa',mode:'official',format:'messages',model:'deepseek-flash'}
          if(m.op==='modelConnections')return {connections,legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
          if(m.op==='location')return {status:'denied'}
          if(m.op==='chatSyncConfig')return {}
          return null
        }}}}
      },f)
      await page.goto(origin)
      page.setDefaultTimeout(4500)
      await page.locator('[data-glass-tab=settings]').click()
      const dlg=page.locator('[data-layout-pane=settings]')
      await dlg.waitFor()
      assert.equal(await dlg.getByRole('navigation').count(),f.compact?1:0,f.name)
      assert.equal(await dlg.getByRole('tabpanel').count(),f.compact?0:1,f.name)
      if(f.name==='android-phone')await page.screenshot({path:path.join(out,'Android-phone-categories.png')})
      await dlg.locator('[data-section="conversation"]').click()
      if(f.compact){
        assert.equal(await dlg.locator('[data-section]').count(),0)
        assert.equal(await dlg.locator('[data-settings-category-back]').count(),1)
      }
      assert.equal(await dlg.locator('[data-agent-setting=enabled]').isChecked(),false)
      const sections=['model','effort','interaction','advanced'].map(key=>dlg.getByTestId('conversation-'+key))
      for (const section of sections) assert.equal(await section.getAttribute('open'),null)
      const order=await dlg.locator('details[data-testid^="conversation-"]').evaluateAll(nodes=>nodes.map(n=>n.dataset.testid))
      assert.deepEqual(order,['conversation-model','conversation-effort','conversation-interaction','conversation-advanced'])
      if(f.name==='iphone'||f.name==='ipad') await page.screenshot({path:path.join(out,f.name+'-conversation-folded.png')})
      await sections[2].locator('summary').click()
      const speech=dlg.getByRole('switch',{name:'自动朗读回复'})
      assert.equal(await speech.isChecked(),false)
      await speech.click()
      const consent=page.getByRole('dialog',{name:'开启自动朗读？'})
      await consent.getByRole('button',{name:'开启朗读'}).click()
      assert.equal(await speech.isChecked(),true)
      if(f.name==='iphone'||f.name==='ipad') await page.screenshot({path:path.join(out,f.name+'-conversation-interaction.png')})
      await speech.uncheck()
      await sections[2].locator('summary').click()
      await sections[0].locator('summary').click()
      await sections[1].locator('summary').click()
      if(f.name==='iphone'||f.name==='ipad') await page.screenshot({path:path.join(out,f.name+'-conversation-expanded.png')})
      const trigger=dlg.getByLabel('默认对话模型',{exact:true})
      assert.equal(await trigger.evaluate(n=>n.tagName),android?'BUTTON':'SELECT')
      if(android){
        await trigger.click()
        const popup=page.locator('[data-settings-picker]')
        await popup.waitFor()
        assert.equal(await popup.getByText('Magpie',{exact:true}).count(),1)
        assert.equal(await popup.getByRole('option',{name:'选择常用模型'}).getAttribute('aria-disabled'),'true')
        assert.equal(await popup.getByRole('option',{name:'示例模型 A'}).getAttribute('aria-selected'),'true')
        if(f.name==='android-phone'||f.name==='android-tablet')await page.screenshot({path:path.join(out,f.name+'-model-picker.png')})
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        assert.match(await trigger.innerText(),/示例模型 B/)
        await popup.waitFor({state:'detached'})
        await trigger.click()
        assert.equal(await page.evaluate(()=>document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true}))),false)
        await popup.waitFor({state:'detached'})
        assert.equal(await dlg.count(),1)
      }
      const groups={
        general:['general-appearance','general-voice-location'],
        data:['data-chat-history','data-cleanup'],
        provider:['model-providers-group'],
        tools:['search-routing-group','image-generation-group','tools-limit'],
        documents:['document-parsing-group'],
        about:['app-update'],
        developer:['developer-mode-group'],
      }
      for(const [category,ids] of Object.entries(groups)){
        if(f.compact)await dlg.locator('[data-settings-category-back]').click()
        await dlg.locator('[data-section="'+category+'"]').click()
        for(const id of ids){
          const fold=dlg.getByTestId(id)
          await fold.waitFor()
          assert.equal(await fold.evaluate(n=>n.tagName),'DETAILS',category)
          assert.notEqual(await fold.getAttribute('data-settings-disclosure'),null,category)
          const body=fold.locator(':scope > .settings-disclosure-body')
          const summary=fold.locator(':scope > summary')
          const opened=await fold.evaluate(n=>n.open)
          assert.equal(opened,false,category+' starts folded')
          assert.equal(await body.isVisible(),opened,category)
          await summary.focus()
          await page.keyboard.press('Enter')
          assert.equal(await body.isVisible(),!opened,category)
          await summary.click()
          assert.equal(await body.isVisible(),opened,category)
        }
        if(android)assert.equal(await dlg.locator('select').count(),0,category)
        if(category==='general'&&(f.name==='iphone'||f.name==='ipad'))
          await page.screenshot({path:path.join(out,f.name+'-general-folds.png')})
        if(category==='data'&&(f.name==='iphone'||f.name==='ipad'))
          await page.screenshot({path:path.join(out,f.name+'-data-folds.png')})
      }
      if(f.compact){
        await dlg.locator('[data-settings-category-back]').click()
        assert.equal(await dlg.locator('[data-section]').count(),9)
      }
      assert.deepEqual(errors,[],f.name)
      console.log('PASS',f.name)
      await page.close()
    }
  }finally{if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
