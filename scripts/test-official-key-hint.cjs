const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath] = process.argv.slice(2)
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
;(async() => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true})
    for (const width of [390, 1024]) {
      const mode = width < 768 ? 'custom' : 'official'
      const page = await browser.newPage({viewport:{width,height:840},locale:'zh-CN',isMobile:width<768,hasTouch:true,userAgent:width<768?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)':'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X)'})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort())
      await page.addInitScript(activeMode => {
        let officialKeyReady=false
        const config={mode:activeMode,format:'completions',officialModel:'deepseek-flash',customModel:'fixture',base:'https://example.com/v1',hasKey:activeMode==='custom'}
        const status = () => ({ready:activeMode==='custom'||officialKeyReady,officialKeyReady,mode:activeMode,format:config.format,
          model:activeMode==='custom'?'fixture':'deepseek-flash',epoch:'test'})
        window.mockProviderSaves=[]
        window.webkit = {messageHandlers:{seekDeck:{postMessage: async m => {
          switch (m.op) {
            case 'status':return status()
            case 'providerConfig':return config
            case 'providerKeyStatus':return {hasKey:m.mode==='official'?officialKeyReady:config.hasKey}
            case 'keyDeviceLabel':return 'iPhone'
            case 'providerSave':
              window.mockProviderSaves.push(m)
              if (m.mode==='official' && m.officialKeyOnly && m.secret) {
                officialKeyReady=true
                window.seekDeckReceive({type:'status',status:status()})
                return config
              }
              throw new Error('Unexpected provider mutation')
            default:return {status:'denied'}
          }
        }}}}
      },mode)
      await page.goto(url)
      const hint=page.getByRole('complementary',{name:'配置官方 API Key'})
      await hint.waitFor({timeout:4000})
      for (const text of ['官方模型','智能搜索','语音识别','TTS','第三方普通对话']) {
        assert((await hint.innerText()).includes(text))
      }
      const composer=page.locator('textarea:visible').first()
      await composer.fill('保留当前草稿')
      await hint.getByRole('button',{name:'配置官方 API Key'}).click()
      const dialog=page.getByRole('dialog')
      await dialog.waitFor({timeout:4000})
      if(width<768) {
        await dialog.getByRole('button',{name:'返回设置',exact:true}).waitFor()
        assert.equal(await dialog.getByRole('navigation',{name:'设置',exact:true}).count(),0)
      } else assert.equal(await dialog.getByRole('tab',{name:'服务商'}).getAttribute('aria-selected'),'true')
      const editor=dialog.getByRole('form',{name:'配置官方 API Key'})
      await editor.getByLabel('配置官方 API Key').fill('example-key-not-real')
      await editor.getByRole('button',{name:'保存官方 API Key'}).click()
      await hint.waitFor({state:'detached',timeout:4000})
      assert.equal(await editor.getByLabel('配置官方 API Key').inputValue(),'')
      const saves=await page.evaluate(()=>window.mockProviderSaves)
      assert.equal(saves.length,1)
      assert.equal(saves[0].mode,'official')
      assert.equal(saves[0].officialKeyOnly,true)
      assert.equal(saves[0].removeKey,undefined)
      assert((await dialog.getByRole('button',{name:'接口模式'}).innerText()).includes(mode==='custom'?'自定义服务商':'DeepSeek 官方 API'))
      await dialog.getByRole('button',{name:'关闭'}).click()
      assert.equal(await composer.inputValue(),'保留当前草稿')
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS official key hint, provider Tab CTA, key-only save, no provider switch, draft preserved')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(e=>{ console.error(e); process.exitCode=1 })
