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
  { label: 'iPhone', width: 390, height: 844, where: { status: 'located', region: 'CN', province: '湖北省', city: '武汉市' } },
  { label: 'iPad', width: 1024, height: 768, dark: true, where: { status: 'denied' } },
  { label: 'manual', width: 430, height: 932, manual: true, where: { status: 'located', region: 'JP' } },
]
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
    for (const f of fixtures) {
      const page = await browser.newPage({viewport:{width:f.width,height:f.height},locale:'zh-CN',isMobile:f.width<500,hasTouch:true,colorScheme:f.dark?'dark':'light'})
      const errors = []
      page.on('pageerror', e => errors.push(String(e)))
      await page.route('**/*', route => route.request().url().startsWith(origin+'/') ? route.continue() : route.abort())
      await page.addInitScript(({where,manual,fakedDevice}) => {
        let config = {mode:'official',format:'completions',officialModel:'deepseek-flash',customModel:'',base:'',hasKey:false}
        let key = ''
        window.ops = []
        if (manual) localStorage.setItem('chat-demo:location', JSON.stringify({region:'CN',province:'440000',city:'440100'}))
        window.webkit = {messageHandlers:{seekDeck:{postMessage: async msg => {
          window.ops.push(msg)
          if (msg.op === 'status') return {ready:config.mode==='custom'||config.hasKey,mode:config.mode,format:config.format,model:config.customModel||config.officialModel,epoch:'qa'}
          if (msg.op === 'location') return where
          if (msg.op === 'keyDeviceLabel') return fakedDevice
          if (msg.op === 'providerConfig') return {...config}
          if (msg.op === 'providerKeyStatus') return {hasKey: msg.mode === config.mode && msg.base===config.base && config.hasKey}
          if (msg.op === 'providerSave') {
            const {op,secret,...draft} = msg
            if ('removeKey' in msg) throw new Error('Legacy removal field must not be sent')
            if (secret === 'mock-write-failure') throw new Error('Simulated Keychain write failure')
            if (secret.trim()) key = secret.trim()
            config={...draft,hasKey:Boolean(key)}
            window.seekDeckReceive({type:'status',status:{ready:true,mode:config.mode,format:config.format,model:config.customModel||config.officialModel,epoch:'changed'}})
            return {...config}
          }
          if (msg.op === 'cancel') return true
          throw new Error('Unexpected op: '+msg.op)
        }}}}
      },{where:f.where,manual:f.manual,fakedDevice:f.label === 'iPad' ? 'iPad' : 'iPhone'})
      await page.goto(origin)
      await page.locator('textarea:visible').first().waitFor()
      assert.equal(await page.getByRole('dialog').count(),0)
      assert.equal(await page.getByRole('button',{name:'服务商设置',exact:true}).count(),0)
      if (f.width<500) await page.getByRole('button',{name:'打开边栏'}).click()
      await page.getByRole('button',{name:'设置',exact:true}).click()
      const dialog=page.getByRole('dialog')
      const home=dialog.getByRole('tab',{name:'通用设置'})
      const data=dialog.getByRole('tab',{name:'数据管理'})
      const tab=dialog.getByRole('tab',{name:'服务商',exact:true})
      assert.equal(await home.getAttribute('aria-selected'),'true')
      if (f.manual) {
        await dialog.getByText('广州市',{exact:true}).waitFor()
        assert.equal(await page.evaluate(() => window.ops.filter(m => m.op === 'location').length),0)
        await dialog.getByRole('button',{name:'自动定位',exact:true}).click()
        await dialog.getByText('日本',{exact:true}).waitFor()
      } else if (f.where.status === 'located') {
        await dialog.getByText('湖北省',{exact:true}).waitFor()
        await dialog.getByText('武汉市',{exact:true}).waitFor()
        if (out) await page.screenshot({path:path.join(out,'ShuHengChat-position-preview.png')})
      } else {
        await dialog.getByText(/未获得定位权限/).waitFor()
        assert.equal(await dialog.getByRole('button',{name:'请选择省份/地区'}).count(),1)
      }
      assert.equal(await dialog.getByRole('checkbox',{name:'聊天时附带大致位置'}).isChecked(),false)
      await data.click()
      assert.equal(await dialog.getByText(/配置服务商/).count(),0)
      await tab.click()
      await dialog.getByRole('button',{name:'接口模式'}).waitFor()
      assert.equal(await page.getByRole('dialog').count(),1)
      assert.equal(await tab.getAttribute('aria-selected'),'true')
      assert.equal(await dialog.locator('a[href="https://chat.deepseek.com/"]').count(),0)
      await dialog.getByText('创建或使用设备专属 API Key',{exact:true}).click()
      await dialog.getByText('书蘅 Chat-'+(f.label==='iPad'?'iPad':'iPhone'),{exact:true}).waitFor()
      const nameInput=dialog.getByLabel(/设备名称/)
      await nameInput.fill('iPhone14')
      await dialog.getByText('书蘅 Chat-iPhone14',{exact:true}).waitFor()
      assert.equal(await dialog.locator('a[href="https://platform.deepseek.com/api_keys"]').count(),1)
      if (out && !f.manual) await page.screenshot({path:path.join(out,'ShuHengChat-provider-'+f.label+'-preview.png')})
      await dialog.getByRole('button',{name:'接口模式'}).click()
      await page.getByRole('option',{name:'自定义服务商'}).click()
      await dialog.getByLabel('接口地址（Base URL）').fill('https://example.com/v1')
      await dialog.getByLabel('模型 ID').fill('test-model')
      await dialog.getByLabel('API Key',{exact:true}).fill('sample-not-a-real-key')
      await dialog.getByRole('button',{name:'保存配置'}).click()
      await dialog.getByText('已保存服务商配置',{exact:true}).waitFor()
      assert.equal(await dialog.getByLabel('API Key',{exact:true}).inputValue(),'')
      assert.equal(await page.evaluate(() => Object.entries(localStorage).some(([k,v]) => (k+v).includes('sample-not-a-real-key'))),false)
      const apiKey = dialog.getByLabel('API Key',{exact:true})
      const save = dialog.getByRole('button',{name:'保存配置'})
      assert.equal(await dialog.getByRole('checkbox',{name:'清除已保存的 Key'}).count(),0)
      assert.equal(await apiKey.getAttribute('placeholder'),'已保存，输入新密钥可覆盖')
      await apiKey.fill('   ')
      assert.equal(await save.isEnabled(),false)
      await dialog.getByLabel('模型 ID').fill('model-with-same-key')
      await save.click()
      await dialog.getByText('已保存服务商配置',{exact:true}).waitFor()
      assert.equal(await apiKey.getAttribute('placeholder'),'已保存，输入新密钥可覆盖')
      await apiKey.fill('mock-write-failure')
      await save.click()
      await dialog.getByText(/保存失败/).waitFor()
      assert.equal(await apiKey.getAttribute('placeholder'),'已保存，输入新密钥可覆盖')
      await apiKey.fill('replacement-test-key')
      await save.click()
      await dialog.getByText('已保存服务商配置',{exact:true}).waitFor()
      assert.equal(await apiKey.inputValue(),'')
      assert.deepEqual(await page.evaluate(()=>window.ops.filter(v=>v.op==='providerSave').map(v=>v.secret)),
        ['sample-not-a-real-key','   ','mock-write-failure','replacement-test-key'])
      assert.deepEqual(errors,[])
      console.log('PASS '+f.label+': sidebar settings only, one provider tab, save, and native location '+f.where.status)
      await page.close()
    }
  } finally { if (browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
