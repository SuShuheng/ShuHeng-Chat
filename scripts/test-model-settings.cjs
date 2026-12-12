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
const fixtures = [
  { name:'iPhone', viewport:{width:390,height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:2 },
  { name:'iPad', viewport:{width:1024,height:768}, isMobile:false, hasTouch:true, deviceScaleFactor:2 },
]
;(async() => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
    for(const fixture of fixtures) {
      const { name, ...options } = fixture
      const page = await browser.newPage({ ...options, locale:'zh-CN', colorScheme: name==='iPhone' ? 'light' : 'dark' })
      const errors = []
      page.on('pageerror',error=>errors.push(String(error)))
      await page.route('**/*', route => route.request().url().startsWith(origin+'/') ? route.continue() : route.abort())
      await page.addInitScript(()=>{
        const connections = [
          {id:'deepseek',kind:'official',label:'DeepSeek 官方 API',base:'https://api.deepseek.com',format:'messages',hasKey:true},
          {id:'magpie',kind:'magpie',label:'Magpie',base:'https://magpie.example/v1',format:'completions',hasKey:true},
          {id:'custom-lab',kind:'custom',label:'示例模型服务',base:'https://api.example/v1',format:'responses',hasKey:true},
        ]
        const ops=[]
        window.modelOps=ops
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>{
          ops.push(msg)
          if(msg.op==='modelConnections') return {connections,legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
          if(msg.op==='status') return {ready:true,officialKeyReady:true,epoch:'mock',mode:'official',model:'deepseek-flash',format:'messages'}
          if(msg.op==='location') return {status:'denied'}
          if(msg.op==='providerConfig') return {mode:'official',officialModel:'deepseek-flash',customModel:'',base:'',format:'messages',hasKey:true}
          if(msg.op==='providerSave') return {mode:'official',officialModel:'deepseek-flash',customModel:'',base:'',format:'messages',hasKey:true}
          if(msg.op==='modelConnectionCatalog') {
            if(msg.id==='magpie') return {models:[
              {id:'openai/gpt-5',label:'GPT-5',efforts:['minimal','low','high'],contextLimit:400000},
              {id:'anthropic/claude-opus',label:'Claude Opus',efforts:['off','low','high','max'],contextLimit:200000},
            ]}
            if(msg.id==='deepseek') return {models: [{id:'deepseek-flash',label:'DeepSeek Flash'},{id:'deepseek-v4-pro',label:'DeepSeek V4 Pro'}]}
            throw new Error('model-list-unavailable')
          }
          if(msg.op==='modelConnectionSave') {
            const id=msg.id??'extra-mock'
            const index=connections.findIndex(it=>it.id===id)
            const next={ id,kind:msg.kind,label:msg.label,base:msg.base,format:msg.format,
              hasKey:!!msg.secret || Boolean(connections[index]?.hasKey) }
            if(index>=0) connections[index]=next; else connections.push(next)
            return next
          }
          if(msg.op==='modelConnectionProbe') return {verified:true}
          return true
        }}}}
      })
      await page.goto(origin)
      const mobileSidebar = page.getByRole('button',{name:'打开边栏'})
      if (fixture.isMobile) await mobileSidebar.click()
      await page.getByRole('button',{name:'设置',exact:true}).click()
      const category=async which=>{
        const back=page.locator('[data-settings-category-back]')
        if(await back.isVisible())await back.click()
        await page.locator('[data-section="'+which+'"]').click()
        if(which==='provider')await page.getByTestId('model-providers-group').locator(':scope > summary').click()
        if(which==='conversation'){
          await page.getByTestId('conversation-model').locator(':scope > summary').click()
          await page.getByTestId('conversation-effort').locator(':scope > summary').click()
        }
      }
      const modelTab={click:()=>category('provider')}
      const conversationTab={click:()=>category('conversation')}
      await modelTab.click()
      await page.getByRole('button',{name:/Magpie API/}).click()
      await page.getByTestId('model-directory-group').locator(':scope > summary').click()
      assert.equal(await page.getByLabel('接口地址（Base URL）').isVisible(),false)
      await page.getByRole('button',{name:'同步模型'}).click()
      await page.getByText('模型目录已同步').waitFor()
      await conversationTab.click()
      let defaults=page.getByLabel('默认对话模型')
      assert.equal(await defaults.locator('option').filter({hasText:'GPT-5'}).count(),0)
      await modelTab.click()
      await page.getByRole('button',{name:/Magpie API/}).click()
      await page.getByTestId('model-directory-group').locator(':scope > summary').click()
      await page.getByRole('listitem').filter({hasText:'GPT-5'}).getByRole('button',{name:'加入常用'}).click()
      await page.getByRole('listitem').filter({hasText:'Claude Opus'}).getByRole('button',{name:'加入常用'}).click()
      await conversationTab.click()
      defaults=page.getByLabel('默认对话模型')
      await defaults.selectOption({label:'GPT-5'})
      const normal=page.getByLabel('普通模式 effort')
      const deep=page.getByLabel('深度思考 effort')
      assert.equal(await normal.locator('option').filter({hasText:'不思考'}).count(),0)
      assert.deepEqual((await deep.locator('option').allTextContents()).slice(1),['minimal','low','high'])
      await normal.selectOption('minimal')
      await deep.selectOption('high')
      await page.getByLabel('设置哪个模型的 effort').selectOption({label:'Magpie · Claude Opus'})
      assert.equal(await normal.locator('option').filter({hasText:'不思考'}).count(),1)
      await normal.selectOption('off')
      await deep.selectOption('max')
      assert((await defaults.inputValue()).includes('gpt-5'))
      await page.getByLabel('设置哪个模型的 effort').selectOption('')
      if (out) await page.screenshot({path:path.join(out,'ShuHengChat-Conversation-'+name+'.png')})
      await modelTab.click()
      if (out) await page.screenshot({path:path.join(out,'ShuHengChat-Models-'+name+'.png')})
      await page.getByRole('button',{name:/Magpie API/}).click()
      await page.getByTestId('model-directory-group').locator(':scope > summary').click()
      if (out) await page.screenshot({path:path.join(out,'ShuHengChat-Magpie-'+name+'.png')})
      await page.getByRole('listitem').filter({hasText:'GPT-5'}).getByRole('button',{name:'移出常用'}).click()
      await page.getByText(/选择另一个默认模型/).waitFor()
      await page.getByRole('button',{name:'测试连接'}).click()
      await page.getByText(/已通过非生成检查/).waitFor()
      assert.equal(await page.evaluate(()=>window.modelOps.filter(op=>op.op==='modelConnectionProbe').length),0)
      await page.getByRole('listitem').filter({hasText:'GPT-5'}).getByRole('button',{name:'测试生成'}).click()
      await page.getByText(/服务商可能收费/).waitFor()
      assert.equal(await page.evaluate(()=>window.modelOps.filter(op=>op.op==='modelConnectionProbe').length),0)
      await page.getByRole('button',{name:'确认发送'}).click()
      await page.getByText(/已验证模型可以/).waitFor()
      assert.equal(await page.evaluate(()=>window.modelOps.filter(op=>op.op==='modelConnectionProbe').length),1)
      const targetRow=page.getByRole('listitem').filter({hasText:'GPT-5'})
      await targetRow.getByRole('button',{name:'模型能力'}).click()
      const cap=targetRow.getByRole('form',{name:'模型能力'})
      await cap.getByLabel('是否支持图像识别').selectOption('on')
      await cap.getByLabel('思考档位来源').selectOption('manual')
      await cap.getByRole('checkbox',{name:'low',exact:true}).uncheck()
      const off = cap.getByRole('checkbox',{name:'off · 不思考',exact:true})
      assert.equal(await off.isChecked(),false)
      await off.check()
      const context=cap.getByLabel('上下文窗口（Token）')
      await context.fill('0')
      await cap.getByRole('button',{name:'保存模型能力'}).click()
      await cap.getByRole('alert').waitFor()
      await context.fill('123456')
      if (out) await page.screenshot({path:path.join(out,'ShuHengChat-Off-Settings-'+name+'.png')})
      await cap.getByRole('button',{name:'保存模型能力'}).click()
      await page.getByText('已保存模型能力',{exact:true}).waitFor()
      await page.getByRole('button',{name:'同步模型'}).click()
      await page.getByText('模型目录已同步').waitFor()
      await targetRow.getByText(/支持图像.*123,456 tokens/).waitFor()
      await conversationTab.click()
      assert.deepEqual((await page.getByLabel('深度思考 effort').locator('option').allTextContents()).slice(1),['minimal','high'])
      assert.equal(await page.getByLabel('普通模式 effort').locator('option[value=off]').count(),1)
      await page.getByLabel('普通模式 effort').selectOption('off')
      assert.equal(await page.getByLabel('深度思考 effort').locator('option[value=off]').count(),0)
      const saved=await page.evaluate(()=> JSON.parse(localStorage.getItem('chat-demo:model-catalog-v1')).overrides)
      assert.deepEqual(saved['["magpie","openai/gpt-5"]'],{ supportsVision:true,efforts:['off','minimal','high'],canDisableThinking:true,contextLimit:123456 })
      assert.equal(saved['["magpie","anthropic/claude-opus"]'],undefined)
      await modelTab.click()
      await page.getByRole('button',{name:/Magpie API/}).click()
      await page.getByTestId('model-directory-group').locator(':scope > summary').click()
      await page.getByText('高级设置',{exact:true}).click()
      const protocol=page.getByLabel('接口协议',{exact:true})
      assert.equal(await protocol.isEnabled(),true)
      await protocol.selectOption('responses')
      await page.getByRole('button',{name:'保存连接'}).click()
      await page.getByText('已保存连接',{exact:true}).waitFor()
      await page.getByLabel('接口地址（Base URL）').fill('https://new-magpie.example/v1')
      await page.getByText(/继续用已保存的 Key/).waitFor()
      assert.equal(await page.getByRole('radio',{name:/是同一服务/}).count(),0)
      assert.equal(await page.getByRole('button',{name:'保存连接'}).isEnabled(),true)
      await page.getByRole('button',{name:'保存连接'}).click()
      await page.getByText('已保存连接',{exact:true}).waitFor()
      const saves=await page.evaluate(()=>window.modelOps.filter(op=>op.op==='modelConnectionSave').map(op=>({
        id:op.id, base:op.base, format:op.format, secret:op.secret, sameService:op.sameService,
      })))
      assert.deepEqual(saves,[
        {id:'magpie',base:'https://magpie.example/v1',format:'responses',secret:'',sameService:undefined},
        {id:'magpie',base:'https://new-magpie.example/v1',format:'responses',secret:'',sameService:undefined},
      ])
      await targetRow.getByRole('button',{name:'模型能力'}).click()
      assert.equal(await targetRow.getByLabel('是否支持图像识别').inputValue(),'on')
      await targetRow.getByRole('button',{name:'恢复接口默认'}).click()
      assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('123456')),false)
      await page.getByRole('button',{name:/全部连接/}).click()
      await page.getByRole('button',{name:/自定义服务商/}).click()
      await page.getByTestId('model-directory-group').locator(':scope > summary').click()
      await page.getByRole('button',{name:'同步模型'}).click()
      await page.getByText(/未验证：服务未返回/).waitFor()
      await page.getByLabel('手动添加 Model ID').fill('manual-fixture')
      await page.getByRole('button',{name:'添加',exact:true}).click()
      await page.getByRole('listitem').filter({hasText:'manual-fixture'}).getByRole('button',{name:'加入常用'}).click()
      await conversationTab.click()
      await page.getByLabel('默认对话模型').selectOption({label:'manual-fixture'})
      assert.deepEqual((await page.getByLabel('深度思考 effort').locator('option').allTextContents()).slice(1),['minimal','low','medium','high','xhigh','max'])
      await page.getByText(/服务商未声明支持范围/).waitFor()
      assert.deepEqual(errors,[])
      console.log('PASS model settings / catalog / favorites / effort / capabilities / paid probe / saved protocol / URL and key reuse: '+name)
      await page.close()
    }
  } finally { if(browser) await browser.close(); server.close() }
})().catch(error=>{console.error(error);process.exitCode=1})
