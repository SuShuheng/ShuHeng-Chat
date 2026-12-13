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
const sizes = [
  {label:'iPhone', viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)'},
  {label:'iPhone-landscape', viewport:{width:844,height:390},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)'},
  {label:'iPad', viewport:{width:1024,height:768},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X)'},
  {label:'iPad-split', viewport:{width:620,height:850},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'},
]
;(async() => {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    for(const fixture of sizes) {
      const {label,...options}=fixture
      const page=await browser.newPage({...options,locale:'zh-CN'})
      const errors=[]
      page.on('pageerror',error=>errors.push(String(error)))
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
      await page.addInitScript(label=>{
        if(label === 'iPad-split') Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5})
        window.imageOps=[]
        window.imageListFailure=false
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>{
          window.imageOps.push(msg.op)
          if(msg.op==='modelConnections') return {
            connections:[
              {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
              {id:'magpie',kind:'magpie',label:'Magpie',base:'https://gateway.example/v1',format:'completions',hasKey:true},
            ],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'},
          }
          if(msg.op==='status')return{ready:true,officialKeyReady:true,epoch:'mock',mode:'official',model:'deepseek-flash',format:'messages'}
          if(msg.op==='magpieImageModels') {
            if(window.imageListFailure)throw new Error('Mock image catalog failure')
            const models=[
              {id:'codex/gpt-image-2',name:'GPT Image'},
              {id:'model-provider/square-illustrator',name:'An image model'},
              {id:'incomplete-model',name:'Invalid option'},
            ]
            return models
          }
          if(msg.op==='location')return{status:'denied'}
          return true
        }}}}
      },label)
      const phone=label.startsWith('iPhone')
      const enter=async()=>{
        if(phone || label==='iPad-split') await page.getByRole('button',{name:'打开边栏'}).click()
        await page.getByRole('button',{name:'设置',exact:true}).click()
        const modal=page.getByRole('dialog')
        const categories=modal.getByRole(phone?'navigation':'tablist',{name:'设置',exact:true})
        const category=(name)=>categories.getByRole(phone?'button':'tab',{name,exact:true})
        const general=modal.getByRole('radiogroup')
        const image=modal.getByTestId('image-generation-group')
        assert.equal(await general.count(),0,'General option groups begin folded')
        assert.equal(await image.count(),0)
        assert.equal(await modal.getByTestId('app-update').count(),0,'General no longer contains App Update')
        assert.equal(await categories.evaluate(node=>getComputedStyle(node.parentElement).flexDirection),phone?'column':'row')
        if(out && !fs.existsSync(path.join(out,'Settings-'+label+'.png'))) {
          fs.mkdirSync(out,{recursive:true})
          await page.screenshot({path:path.join(out,'Settings-'+label+'.png')})
        }
        await category('对话').click()
        assert.equal(await image.count(),0,'Conversation no longer contains Image Generation')
        if(phone) {
          assert.equal(await categories.count(),0,'iPhone detail hides the chooser')
          const back=modal.getByRole('button',{name:'返回设置',exact:true})
          await back.click()
          assert.equal(await category('对话').evaluate(node=>node===document.activeElement),true)
        } else assert.equal(await category('对话').getAttribute('aria-selected'),'true')
        await category('生图').click()
        await image.locator(':scope > summary').click()
        if(out && !fs.existsSync(path.join(out,'ImageSettings-'+label+'.png'))) {
          await page.screenshot({path:path.join(out,'ImageSettings-'+label+'.png')})
        }
        return image
      }
      await page.goto(origin)
      let section=await enter()
      const recover=section.getByRole('switch',{name:'后台取回图片'})
      assert.equal(await recover.isChecked(),false)
      if(out&&['iPhone','iPad'].includes(label)){
        await recover.scrollIntoViewIfNeeded()
        await page.screenshot({path:path.join(out,'ImageBackgroundRecovery-'+label+'.png')})
      }
      await recover.check()
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('chat-demo:image-generation-v1')).backgroundRecovery),true)
      await recover.uncheck()
      let picker=section.getByLabel('生图模型',{exact:true})
      let resolution=section.getByLabel('默认分辨率')
      assert.equal(await picker.inputValue(),'codex/gpt-image-2')
      assert.equal(await resolution.inputValue(),'')
      await section.getByText('模型默认',{exact:true}).waitFor()
      await section.getByRole('button',{name:'同步生图模型'}).click()
      await section.getByText('已同步 Magpie 生图目录。',{exact:true}).waitFor()
      await picker.selectOption('model-provider/square-illustrator')
      assert.equal(await picker.locator('option').filter({hasText:'Invalid option'}).count(),0)
      await resolution.selectOption('1536x1024')
      await section.getByText('手动指定模型 ID',{exact:true}).click()
      await section.getByLabel('完整模型 ID').fill('bare-id')
      await section.getByRole('button',{name:'设为生图默认'}).click()
      await section.getByRole('alert').waitFor()
      await section.getByLabel('完整模型 ID').fill('other-provider/image-model')
      await section.getByRole('button',{name:'设为生图默认'}).click()
      assert.equal(await picker.inputValue(),'other-provider/image-model')
      assert.match(await picker.locator('option:checked').innerText(),/未在本次目录中验证/)
      const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('chat-demo:image-generation-v1')))
      assert.deepEqual(saved,{model:'other-provider/image-model',size:'1536x1024',backgroundRecovery:false})
      assert.equal(await page.evaluate(()=>window.imageOps.filter(op=>op==='magpieImageModels').length),1)
      await page.reload()
      section=await enter()
      picker=section.getByLabel('生图模型',{exact:true})
      resolution=section.getByLabel('默认分辨率')
      assert.equal(await picker.inputValue(),'other-provider/image-model')
      assert.equal(await resolution.inputValue(),'1536x1024')
      await resolution.selectOption('')
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('chat-demo:image-generation-v1')).size),undefined)
      await page.evaluate(()=>{window.imageListFailure=true})
      await section.getByRole('button',{name:'同步生图模型'}).click()
      await section.getByText(/无法读取 Magpie 生图目录/).waitFor()
      assert.equal(await picker.inputValue(),'other-provider/image-model')
      assert.deepEqual(errors,[])
      console.log('PASS image settings default, catalog/manual IDs, resolution, persistence, offline path: '+label)
      await page.close()
    }
  } finally {await browser.close();server.close()}
})().catch(error=>{ console.error(error);process.exitCode=1 })
