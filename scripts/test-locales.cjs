const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const http = require('node:http')
const fs = require('node:fs')
const [assets, executablePath] = process.argv.slice(2)
const root = path.resolve(assets)
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.woff2':'font/woff2' }
const server = http.createServer((req,res) => {
  try {
    const pathname = new URL(req.url,'http://localhost').pathname
    const p=path.resolve(root, '.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)))
    if (!p.startsWith(root+path.sep)||!fs.statSync(p).isFile()) return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':mime[path.extname(p)]||'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  } catch { res.writeHead(404).end() }
})
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+server.address().port
  let browser
  try{
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
    for (const [system,expected,menu,setting,language] of [
      ['zh-HK','zh-TW','打開邊欄','設定','應用程式顯示語言'],
      ['zh-CN','zh-CN','打开边栏','设置','应用显示语言'],
      ['ja-JP','en-US','Open sidebar','Settings','App display language'],
    ]){
      const page=await browser.newPage({viewport:{width:390,height:844},locale:system,isMobile:true,hasTouch:true})
      const errors=[]
      page.on('pageerror', error=>errors.push(error.message))
      await page.route('**/*', route=>route.request().url().startsWith(url+'/')?route.continue():route.abort())
      await page.addInitScript(()=>{
        window.localeCalls=[]
        window.webkit={messageHandlers:{seekDeck:{postMessage:async payload=>{
          if(payload.op==='displayLocale') window.localeCalls.push(payload.preference)
          if(payload.op==='status') return {ready:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'qa'}
          if(payload.op==='location') return {status:'located',region:'CN',province:'广东省',city:'广州市'}
          if(payload.op==='providerConfig') return {mode:'official',format:'messages',base:'',officialModel:'deepseek-flash',customModel:'',hasKey:true}
          return true
        }}}}
      })
      await page.goto(url)
      await page.getByRole('button',{name:menu,exact:true}).click()
      await page.getByRole('button',{name:setting,exact:true}).click()
      const dialog=page.getByRole('dialog')
      assert.equal(await page.locator('html').getAttribute('lang'),expected)
      await dialog.getByRole('button',{name:language,exact:true}).click()
      const list=page.getByRole('listbox')
      assert.equal(await list.getByRole('option').count(),4)
      await list.getByRole('option',{name:'繁體中文'}).click()
      await dialog.getByRole('button',{name:'應用程式顯示語言'}).waitFor()
      assert.equal(await page.locator('html').getAttribute('lang'),'zh-TW')
      await dialog.getByRole('tab',{name:'服務商'}).click()
      await dialog.getByText('介面模式',{exact:true}).or(dialog.getByText('接口模式',{exact:true})).waitFor()
      assert.equal(await page.evaluate(()=>localStorage.getItem('chat-demo:locale')),'zh-TW')
      assert.equal((await page.evaluate(()=>window.localeCalls)).at(-1),'zh-TW')
      await page.reload()
      await page.getByRole('button',{name:'打開邊欄'}).click()
      await page.getByRole('button',{name:'設定',exact:true}).click()
      await dialog.getByRole('button',{name:'應用程式顯示語言'}).click()
      await list.getByRole('option',{name:'English'}).click()
      await dialog.getByRole('button',{name:'App display language'}).waitFor()
      await dialog.getByRole('button',{name:'App display language'}).click()
      await list.getByRole('option',{name:'Automatic (System)'}).click()
      assert.equal(await page.locator('html').getAttribute('lang'),expected)
      await page.evaluate(()=>{
        Object.defineProperty(navigator,'language',{configurable:true,value:'zh-Hant-HK'})
        window.dispatchEvent(new Event('languagechange'))
      })
      assert.equal(await page.locator('html').getAttribute('lang'),'zh-TW')
      assert.deepEqual(errors,[])
      console.log('PASS display locale '+system+': auto, override, live change, native sync, reload')
      await page.close()
    }
  }finally{if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
