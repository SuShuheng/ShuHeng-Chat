const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [root, executablePath] = process.argv.slice(2)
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
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    const page=await browser.newPage({viewport:{width:1170,height:820},locale:'zh-CN'})
    const errors=[],unexpected=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',r=>{
      if(r.request().url().startsWith(origin+'/')||r.request().url().startsWith('data:'))return r.continue()
      unexpected.push(r.request().url())
      return r.abort()
    })
    await page.addInitScript(()=>{
      localStorage.setItem('chat-demo:locale','zh-CN')
      const model='deepseek-flash'
      window.ops=[]
      window.bridgeRequests=[]
      window.started=0
      window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
        if(req.op==='status')return {ready:true,officialKeyReady:true,epoch:'fixture',mode:'official',model,format:'messages'}
        if(req.op==='location')return {status:'denied'}
        if(req.op.startsWith('code')){window.ops.push(req);return true}
        if(req.op!=='request')return true
        const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),ch=>ch.charCodeAt(0))))
        const {id}=req
        const emit=(events)=>{
          const bytes=new TextEncoder().encode(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''))
          window.seekDeckReceive({type:'data',id,data:btoa(String.fromCharCode(...bytes))})
        }
        const start=()=>{window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'});emit([
          {type:'message_start',message:{id,model}},
          {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
        ])}
        const delta=text=>emit([{type:'content_block_delta',index:0,delta:{type:'text_delta',text}}])
        const end=()=>{emit([{type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},
          {type:'message_stop'}]);window.seekDeckReceive({type:'end',id})}
        if(body.system?.startsWith('Produce a concise chat title')){setTimeout(()=>{start();delta('代码预览验证');end()},15);return true}
        window.bridgeRequests.push({id})
        window.finishCode=()=>end()
        window.appendCode=(text)=>delta(text)
        setTimeout(()=>{start();delta('开始：\n\n');window.started++},15)
        return true
      }}}}
    })
    const fence=String.fromCharCode(96).repeat(3)
    const block=(kind,code)=>fence+kind+'\n'+code+'\n'+fence+'\n\n'
    const first='<title>离线示例</title><button id="play">开始</button><script>document.getElementById("play").onclick=()=>{document.getElementById("play").textContent="完成"}</script>'
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40" onload="void(0)"><title>圆形</title><style>.dot{fill:red}</style><circle class="dot" cx="20" cy="20" r="16"/><image href="https://fixture.invalid/ignore.png"/><foreignObject width="10" height="10"><div>removed</div></foreignObject></svg>'
    await page.goto(origin)
    const composer=page.locator('textarea:visible').first()
    const submit=async(prompt,n)=>{
      await composer.fill(prompt);await composer.press('Enter')
      await page.waitForFunction(n=>window.bridgeRequests.length===n&&window.started===n,n)
      await page.getByText('开始：',{exact:true}).last().waitFor()
    }
    await submit('验证代码预览',1)
    await page.evaluate(({fence,first})=>window.appendCode(fence+'html\n'+first),{fence,first})
    const html=page.locator('[data-testid=code-artifact][data-kind=html]').first()
    await html.locator('[role=status]').filter({hasText:'正在编写代码'}).waitFor()
    assert.equal((await page.evaluate(()=>window.ops)).length,0)
    await page.evaluate(fence=>window.appendCode('\n'+fence+'\n\n'),fence)
    await page.waitForFunction(()=>document.querySelector('[data-kind=html]')?.dataset.state==='ready')
    assert.equal((await page.evaluate(()=>window.ops)).length,0,'default does not open sidebar')
    await html.getByRole('button',{name:'预览',exact:true}).click()
    await page.getByTestId('native-code-preview').waitFor()
    await page.waitForFunction(()=>window.ops.some(x=>x.op==='codePreviewShow'))
    const request=await page.evaluate(()=>window.ops.find(x=>x.op==='codePreviewShow'))
    assert.equal(request.html,first)
    assert.match(request.id,/^[A-Za-z0-9._-]+$/)
    const side=page.getByTestId('code-preview-content')
    await side.getByRole('button',{name:'源码',exact:true}).click()
    assert.equal(await page.getByTestId('code-preview-source').innerText(),first)
    await page.waitForFunction(()=>window.ops.some(x=>x.op==='codePreviewHide'))
    await page.evaluate(text=>window.appendCode(text),block('svg',svg)+block('python','print("hello")'))
    await page.evaluate(()=>window.finishCode())
    const drawing=page.locator('[data-testid=code-artifact][data-kind=svg]').first()
    await drawing.getByRole('img',{name:'SVG 预览图'}).waitFor()
    const uri=await drawing.getByRole('img',{name:'SVG 预览图'}).getAttribute('src')
    const sanitized=decodeURIComponent(uri.slice(uri.indexOf(',')+1))
    assert(sanitized.includes('<circle')&&sanitized.includes('.dot{fill:red}'))
    assert(!/fixture\.invalid|foreignObject|onload/i.test(sanitized))
    await drawing.getByRole('button',{name:'分享',exact:true}).click()
    await page.getByRole('menuitem',{name:'分享 SVG',exact:true}).click()
    await page.waitForFunction(()=>window.ops.some(x=>x.name==='preview.svg'))
    assert.equal(await page.evaluate(()=>window.ops.find(x=>x.name==='preview.svg').text),sanitized)
    await drawing.getByRole('button',{name:'分享',exact:true}).click()
    await page.getByRole('menuitem',{name:'分享 PNG',exact:true}).click()
    await page.waitForFunction(()=>window.ops.some(x=>x.name==='preview.png'))
    assert.match(await page.evaluate(()=>window.ops.find(x=>x.name==='preview.png').png),/^data:image\/png;base64,iVBOR/)
    await drawing.getByRole('button',{name:'分享',exact:true}).click()
    await page.getByRole('menuitem',{name:'复制图像',exact:true}).click()
    await page.waitForFunction(()=>window.ops.some(x=>x.op==='codeArtifactCopyImage'))
    const beforeQuote=await page.evaluate(()=>window.bridgeRequests.length)
    await drawing.getByRole('button',{name:'分享',exact:true}).click()
    await page.getByRole('menuitem',{name:'引用到下一轮',exact:true}).click()
    const quoted=page.locator('[title="image-reference.png"]')
    await quoted.getByRole('img',{name:'image-reference.png'}).waitFor()
    assert.equal(await page.evaluate(()=>window.bridgeRequests.length),beforeQuote,'reference stages a draft without sending')
    await quoted.getByRole('button',{name:'删除',exact:true}).click()
    await quoted.waitFor({state:'detached'})
    const sourceRow=await page.locator('[data-session-id]').first().getAttribute('data-session-id')
    assert(sourceRow)
    await page.evaluate(()=>{
      const real=HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob=function(...args){
        HTMLCanvasElement.prototype.toBlob=real
        window.finishDelayedSvgQuote=()=>real.apply(this,args)
      }
    })
    await drawing.getByRole('button',{name:'分享',exact:true}).click()
    await page.getByRole('menuitem',{name:'引用到下一轮',exact:true}).click()
    await page.waitForFunction(()=>window.finishDelayedSvgQuote)
    await page.getByRole('button',{name:'开启新对话',exact:true}).click()
    await drawing.waitFor({state:'detached'})
    await page.locator('[data-session-id='+JSON.stringify(sourceRow)+']').click()
    await drawing.waitFor()
    await composer.fill('新草稿不应自动附带旧图片')
    await page.evaluate(()=>window.finishDelayedSvgQuote())
    await page.waitForTimeout(300)
    assert.equal(await quoted.count(),0,'stale A to B to A conversion does not change the new draft')
    await composer.fill('')

    await drawing.getByRole('button',{name:'源码',exact:true}).click()
    await drawing.getByText(/<foreignObject/, {exact:false}).first().waitFor()
    const python=page.locator('.md-code-block').filter({hasText:'python'}).first()
    await python.getByRole('button',{name:'分享',exact:true}).click()
    await page.getByRole('menuitem',{name:'以文件分享',exact:true}).click()
    await page.waitForFunction(()=>window.ops.some(x=>x.name==='code.py'&&x.text==='print("hello")'))

    const openAdvanced=async()=>{
      await page.getByRole('button',{name:'设置',exact:true}).click()
      await page.getByRole('tab',{name:'对话',exact:true}).or(page.getByRole('button',{name:'对话',exact:true})).click()
      const advanced=page.getByTestId('conversation-advanced')
      await advanced.getByText('高级',{exact:true}).click()
      return advanced
    }
    const advanced=await openAdvanced()
    const setting=advanced.getByRole('combobox',{name:'代码预览'})
    const automatic=advanced.getByRole('switch',{name:'HTML 渲染完成后自动打开右栏'})
    assert.equal(await setting.inputValue(),'auto')
    assert.equal(await automatic.isChecked(),false)
    await automatic.check()
    await setting.selectOption('manual')
    assert.equal(await automatic.isDisabled(),true)
    await page.keyboard.press('Escape')
    const before=await page.evaluate(()=>window.ops.filter(x=>x.op==='codePreviewShow').length)
    await submit('手动模式',2)
    await page.evaluate(text=>{window.appendCode(text);window.finishCode()},block('html','<title>手动项目</title><p>示例</p>')+block('svg',svg))
    const manual=page.locator('[data-testid=code-artifact][data-kind=html]').filter({has:page.getByText('手动项目',{exact:true})})
    await manual.getByRole('button',{name:'预览',exact:true}).waitFor()
    assert.equal(await manual.getAttribute('data-state'),'source')
    await page.waitForFunction(()=>document.querySelectorAll('[data-testid=code-artifact][data-kind=svg]').length===2)
    assert.equal(await page.locator('[data-testid=code-artifact][data-kind=svg]').last().getAttribute('data-state'),'source')
    assert.equal(await page.evaluate(()=>window.ops.filter(x=>x.op==='codePreviewShow').length),before)
    await manual.getByRole('button',{name:'预览',exact:true}).click()
    await page.waitForFunction(()=>window.ops.some(x=>x.op==='codePreviewShow'&&x.html.includes('手动项目')))
    const newSettings=await openAdvanced()
    await newSettings.getByRole('combobox',{name:'代码预览'}).selectOption('auto')
    assert.equal(await newSettings.getByRole('switch',{name:'HTML 渲染完成后自动打开右栏'}).isChecked(),true)
    await page.keyboard.press('Escape')
    await submit('自动打开模式',3)
    await page.evaluate(text=>{window.appendCode(text);window.finishCode()},block('html','<title>自动项目</title><p>示例</p>'))
    await page.waitForFunction(()=>window.ops.some(x=>x.op==='codePreviewShow'&&x.html.includes('自动项目')))
    assert.equal(await page.locator('#right-tab-preview').count(),1)
    assert.equal(await side.getByText('自动项目',{exact:true}).count(),1)
    assert.equal(await side.getByText('手动项目',{exact:true}).count(),0)
    assert.deepEqual(errors,[])
    assert.deepEqual(unexpected,[])
    console.log('PASS code fences while streaming, HTML sidebar/source, safe SVG and PNG, native code sharing, manual mode')
  } finally {await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
