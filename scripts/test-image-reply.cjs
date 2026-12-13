const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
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
;(async() => {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    const makePage=async (wide=false) => {
    const page=await browser.newPage({viewport:wide?{width:1024,height:768}:{width:390,height:844},isMobile:!wide,hasTouch:true,locale:'zh-CN'})
    const errors=[]
    page.on('pageerror', error=>errors.push(String(error)))
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
    await installTurnTitleFixture(page)
    await page.addInitScript(()=>{
      const raster = (color) => {
        const canvas = document.createElement('canvas')
        canvas.width = 768; canvas.height = 512
        const ctx = canvas.getContext('2d')
        const glyphs=['✿','☾','✦','♡','☀','❀']
        const colors=['#f497c2','#a491ef','#73cbb9','#feb78a','#a5bafa','#efa394']
        for(let i=0;i<6;i++) {
          const x=140+245*(i%3), y=128+235*Math.floor(i/3)
          ctx.save(); ctx.translate(x,y); ctx.rotate((i%3-1)*.17); ctx.beginPath()
          for(let j=0;j<96;j++) {
            const a=j*Math.PI/48, r=74+9*Math.sin(a*(5+i%2)+i)
            if(!j)ctx.moveTo(r,0); else ctx.lineTo(r*Math.cos(a),r*Math.sin(a))
          }
          ctx.closePath(); ctx.strokeStyle='#fffcf5';ctx.lineWidth=16;ctx.stroke()
          ctx.fillStyle=color=== '#775df4'?colors[i]:colors[5-i];ctx.fill()
          ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 76px Georgia'
          ctx.strokeStyle='#fffddd';ctx.fillStyle='#442d69';ctx.lineWidth=5
          ctx.strokeText(glyphs[i],0,0);ctx.fillText(glyphs[i],0,0)
          ctx.restore()
        }
        return {dataUrl:canvas.toDataURL(),width:768,height:512}
      }
      window.ops=[]
      window.imageError = ''
      window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>{
        window.ops.push(msg)
        if(msg.op==='modelConnections') return {
          connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
            {id:'magpie',kind:'magpie',label:'Magpie',base:'https://gateway.example/v1',format:'completions',hasKey:true},
          ],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'},
        }
        if(msg.op==='status')return{ready:true,officialKeyReady:true,registry:true,epoch:'mock',mode:'official',model:'deepseek-flash',format:'messages'}
        if(msg.op==='request'){
          const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(msg.body),c=>c.charCodeAt(0))))
          const narration=JSON.stringify(body.messages).includes('[App image tool result:')
          if(!narration&&!body.tools?.some(t=>t.name==='shuheng_image')) throw Error('planner tool missing')
          const content=body.messages.filter(t=>t.role==='user').at(-1).content
          const text=typeof content==='string'?content:content.map(x=>x.text??'').join(' ')
          const edit=body.system.includes('pinned image #1')
          const input={action:edit?'edit':'generate',prompt:edit?text.split(']\n').at(-1):'整理后的糖果色贴纸提示',...(edit?{source:1}:{n:2})}
          const id=msg.id
          setTimeout(()=>{
            const frames=[{type:'message_start',message:{id,model:'deepseek-flash'}},
              {type:'content_block_start',index:0,content_block:narration?{type:'text',text:'图片已经准备好。'}:{type:'tool_use',id:'tc',name:'shuheng_image',input}},
              {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:narration?'end_turn':'tool_use'}},{type:'message_stop'}]
            const wire=frames.map(v=>'data: '+JSON.stringify(v)+'\n\n').join('')
            const bin=new TextEncoder().encode(wire)
            window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
            window.seekDeckReceive({type:'data',id,data:btoa(String.fromCharCode(...bin))})
            window.seekDeckReceive({type:'end',id})
          },20)
          return true
        }
        if(msg.op==='magpieImageRun') {
          await new Promise(resolve=>setTimeout(resolve,window.imageDelay ?? 950))
          if(window.imageError) throw new Error(window.imageError)
          return {images:Array.from({length:msg.n},(_, i)=>raster(i?'#52e1b8':'#775df4'))}
        }
        if(msg.op==='prepareVisionFile')return msg.kind==='imageOCR'
          ? {text:'Image selected for editing'} : {images:[msg.body]}
        if(msg.op==='location')return{status:'denied'}
        return true
      }}}}
    })
    return {page,errors}
    }
    const {page,errors}=await makePage()
    await page.goto(origin)
    const input=page.getByPlaceholder('请输入消息')
    await page.evaluate(()=>window.imageDelay=2400)
    await input.fill('/图像生成 2张 1024x1024 糖果色贴纸')
    await input.press('Enter')
    const pending=page.locator('[data-turn-image-live] [data-image-job-state=pending]')
    const processHeader=page.locator('[data-turn-process] > button').last()
    await pending.getByText('正在生成图片').waitFor()
    assert.equal(await pending.locator('[aria-hidden] > span').count(),195)
    if(out) await page.screenshot({path:path.join(out,'image-wait-iphone.png')})
    await processHeader.locator('[data-turn-live-state]').getByText('正在生成图像',{exact:true}).waitFor()
    assert.equal(await processHeader.getByTestId('turn-thought-preview').count(),0)
    await processHeader.click()
    await processHeader.locator('[data-turn-live-state]').getByText('正在生成图像',{exact:true}).waitFor()
    if(out) await page.screenshot({path:path.join(out,'image-status-iphone.png')})
    const ready=page.locator('[data-final-images] [data-image-job-state=complete]')
    await ready.getByText(/与请求尺寸不同.*1024x1024.*768×512/).waitFor()
    assert.equal(await processHeader.locator('[data-turn-live-state]').count(),0)
    await processHeader.click()
    await page.locator('[data-turn-tool=image]').last().locator('summary').click()
    const preview=page.locator('.turn-tool-image [data-image-job-state=complete]').last()
    await preview.getByRole('button',{name:'查看图片 (2)',exact:true}).waitFor()
    assert((await preview.boundingBox()).width <= 221)
    assert.equal(await preview.locator('button[data-count="2"]').count(),1)
    await processHeader.click()
    if(out) await page.screenshot({path:path.join(out,'image-reply-iphone.png')})
    const stack=ready.getByRole('button',{name:'查看图片 (2)',exact:true})
    const card=await stack.boundingBox()
    assert(card && card.width>50)
    const c=await page.context().newCDPSession(page)
    const x=Math.floor(card.x+card.width*.51),y=Math.floor(card.y+card.height*.4)
    await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x,y}]})
    await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:1,x:x-68,y}]})
    await page.waitForFunction(()=>document.querySelector('[data-dragging=true]'))
    const during=await stack.evaluate(el=>el.style.getPropertyValue('--card-shift'))
    assert(parseFloat(during)<-50)
    if(out) await page.screenshot({path:path.join(out,'image-stack-motion-iphone.png')})
    await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await page.waitForFunction(()=>document.querySelector('[data-card-index="1"]'))
    assert.equal(await stack.getAttribute('data-card-index'),'1')
    await stack.click()
    const gallery=page.getByRole('dialog',{name:'查看图片'})
    await gallery.getByText('2 / 2',{exact:true}).waitFor()
    const gallerySize=await gallery.boundingBox()
    assert(gallerySize.width===390 && gallerySize.height===844)
    if(out) await page.screenshot({path:path.join(out,'image-viewer-iphone.png')})
    await gallery.getByRole('button',{name:'下一张'}).click()
    await gallery.getByText('1 / 2',{exact:true}).waitFor()
    await gallery.getByRole('button',{name:'更多选项'}).click()
    await gallery.getByRole('button',{name:'放大'}).click()
    await gallery.getByRole('button',{name:'重置缩放'}).click()
    assert.equal(await gallery.getByRole('button',{name:'重置缩放'}).isDisabled(),true)
    const img=gallery.getByRole('img',{name:'生成的图片'})
    const rect=await img.boundingBox()
    assert(rect && rect.height > 20 && rect.width > 20)
    await gallery.press('Escape')
    const cx=Math.round(rect.x+rect.width/2), cy=Math.round(rect.y+rect.height/2)
    await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:11,x:cx-28,y:cy},{id:12,x:cx+28,y:cy}]})
    await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:11,x:cx-64,y:cy},{id:12,x:cx+65,y:cy}]})
    await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    assert.match(await img.getAttribute('style'),/scale\(2\./)
    await gallery.getByRole('button',{name:'更多选项'}).click()
    await gallery.getByRole('button',{name:'重置缩放'}).click()
    await gallery.press('Escape')
    await gallery.getByRole('button',{name:'保存图片'}).click()
    await gallery.getByText('图像已保存到照片').waitFor()
    await page.waitForFunction(()=>window.ops.some(msg=>msg.op==='saveGeneratedImage'&&msg.dataUrl.startsWith('data:image/png')))
    await gallery.getByRole('button',{name:'分享',exact:true}).click()
    await gallery.getByRole('button',{name:'这张图片',exact:true}).click()
    await page.waitForFunction(()=>window.ops.some(msg=>msg.op==='exportGeneratedImage'&&msg.dataUrl.startsWith('data:image/png')))
    await gallery.getByRole('button',{name:'分享',exact:true}).click()
    await gallery.getByRole('button',{name:'分享提示词',exact:true}).click()
    await gallery.getByText('仅分享提示词文字，不创建公开链接。').waitFor()
    if(out) await page.screenshot({path:path.join(out,'image-share-iphone.png')})
    await gallery.getByLabel('分享提示词').getByRole('button',{name:'分享',exact:true}).click()
    await page.waitForFunction(()=>window.ops.some(msg=>msg.op==='shareGeneratedPrompt'&&msg.text.includes('贴纸')))
    await gallery.getByLabel('分享提示词').getByRole('button',{name:'关闭',exact:true}).click()
    await gallery.getByRole('button',{name:'编辑这张图片'}).click()
    const editor=page.getByRole('dialog',{name:'编辑图片'})
    assert.equal(await editor.getByRole('button',{name:'擦除标记',exact:true}).count(),0,'plain editor has no permanent mask toolbar')
    assert.equal(await editor.getByRole('button',{name:'标记局部',exact:true}).count(),1)
    if(out) await page.screenshot({path:path.join(out,'image-glass-edit-iphone.png')})
    if(process.env.SH_TRACE_ONLY!=='1') {
    await editor.getByRole('button',{name:'标记局部',exact:true}).click()
    const canvas=await editor.locator('canvas').boundingBox()
    assert(canvas && canvas.width > 30)
    const stroke=async (x,y) => {
      await page.mouse.move(canvas.x+canvas.width*x,canvas.y+canvas.height*y)
      await page.mouse.down()
      await page.mouse.move(canvas.x+canvas.width*(x+.16),canvas.y+canvas.height*(y+.08),{steps:6})
      await page.mouse.up()
    }
    await stroke(.2,.2)
    await editor.getByRole('button',{name:'撤销',exact:true}).click()
    assert.equal(await editor.getByRole('button',{name:'撤销',exact:true}).isDisabled(),true)
    await stroke(.5,.55)
    await editor.getByRole('button',{name:'擦除标记',exact:true}).click()
    await stroke(.57,.63)
    }
    await editor.getByLabel('描述你想修改的内容').fill('只修改画出的区域')
    await editor.getByRole('button',{name:'发送修改'}).click()
    await page.waitForFunction(maskRequired=>window.ops.some(msg=>msg.op==='magpieImageRun'&&msg.source&&(!maskRequired||msg.mask)),process.env.SH_TRACE_ONLY!=='1')
    await pending.waitFor()
    await processHeader.locator('[data-turn-live-state]').getByText('正在编辑图像',{exact:true}).waitFor()
    assert.equal(await processHeader.getByTestId('turn-thought-preview').count(),0)
    await processHeader.click()
    await processHeader.locator('[data-turn-live-state]').getByText('正在编辑图像',{exact:true}).waitFor()
    if(out) await page.screenshot({path:path.join(out,'image-edit-status-iphone.png')})
    if(process.env.SH_TRACE_ONLY!=='1') {
    const alpha=await page.evaluate(async()=>{
      const req=window.ops.find(msg=>msg.op==='magpieImageRun'&&msg.source)
      const bitmap=new Image(); bitmap.src=req.mask; await bitmap.decode()
      const canvas=document.createElement('canvas'); canvas.width=bitmap.width; canvas.height=bitmap.height
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0)
      return [...[ [0,0],[384,282] ].map(([x,y])=>ctx.getImageData(x,y,1,1).data[3]),bitmap.width,bitmap.height]
    })
    assert.deepEqual(alpha,[255,0,768,512])
    }
    await ready.nth(1).getByRole('button',{name:'查看图片 (1)',exact:true}).waitFor()
    if(process.env.SH_TRACE_ONLY!=='1') {
    await page.evaluate(()=>window.imageError='image-quota')
    await ready.first().getByRole('button',{name:'重新生成一组'}).click()
    const revealLastImage=async state=>{
      const job=page.locator('[data-turn-tool=image][data-tool-state='+state+']').last()
      await job.waitFor({state:'attached'})
      const panel=job.locator('xpath=ancestor::*[@data-turn-process][1]').locator(':scope > button')
      if(await panel.getAttribute('aria-expanded')==='false') await panel.click()
      const summary=job.locator('summary')
      if(await job.getAttribute('open')===null)await summary.click()
    }
    await revealLastImage('failed')
    const failed=page.locator('[data-image-job-state=failed]')
    await failed.getByText('Magpie 返回余额或额度不足。').waitFor()
    const beforeRetry=await page.evaluate(()=>window.ops.filter(msg=>msg.op==='magpieImageRun').length)
    await failed.last().getByRole('button',{name:'重试缺少的图片'}).click()
    await page.waitForFunction(before=>window.ops.filter(msg=>msg.op==='magpieImageRun').length>before,beforeRetry)
    await page.locator('[data-turn-image-live]').waitFor({state:'detached'})
    await revealLastImage('failed')
    await failed.last().getByText('Magpie 返回余额或额度不足。').waitFor()
    await page.evaluate(()=>window.imageError='image-timeout')
    await failed.first().getByRole('button',{name:'重新生成一组'}).click()
    await revealLastImage('unknown')
    const unknown=page.locator('[data-image-job-state=unknown]')
    await unknown.getByText(/不会自动重试/).waitFor()
    assert.equal(await unknown.getByRole('button').count(),0)
    }
    const ops=await page.evaluate(()=>window.ops.map(msg=>msg.op))
    assert(ops.filter(op=>op==='request').length>=1,'the chat model must plan image generation')
    assert.deepEqual(errors,[])
    if(out) {
      const wide=(await makePage(true)).page
      await wide.goto(origin)
      await wide.evaluate(()=>window.imageDelay=2400)
      await wide.getByPlaceholder('请输入消息').fill('/图像生成 2张 绘制六款糖果色贴纸')
      await wide.getByPlaceholder('请输入消息').press('Enter')
      await wide.locator('[data-turn-image-live]').waitFor()
      await wide.screenshot({path:path.join(out,'image-wait-ipad.png')})
      const wideHeader=wide.locator('[data-turn-process] > button').last()
      await wideHeader.click()
      await wideHeader.getByText('正在生成图像',{exact:true}).waitFor()
      await wide.screenshot({path:path.join(out,'image-status-ipad.png')})
      await wide.locator('[data-final-images]').getByRole('button',{name:'查看图片 (2)',exact:true}).click()
      await wide.getByRole('button',{name:'编辑这张图片'}).click()
      const edit=wide.getByRole('dialog',{name:'编辑图片'})
      await edit.getByLabel('描述你想修改的内容').fill('把这一枚贴纸换成浅蓝色，保留透明背景')
      await edit.getByLabel('描述你想修改的内容').blur()
      await wide.screenshot({path:path.join(out,'image-glass-edit-ipad.png')})
      await edit.getByRole('button',{name:'标记局部',exact:true}).click()
      const dims=await edit.locator('canvas').boundingBox()
      await wide.mouse.move(dims.x+dims.width*.18,dims.y+dims.height*.22)
      await wide.mouse.down()
      for(let i=0;i<=36;i++) {
        const a=i*Math.PI/18
        await wide.mouse.move(dims.x+dims.width*(.18+.09*Math.cos(a)),dims.y+dims.height*(.23+.12*Math.sin(a)))
      }
      await wide.mouse.up()
      await edit.getByLabel('描述你想修改的内容').blur()
      await wide.screenshot({path:path.join(out,'image-editor-ipad.png')})
    }
    console.log(process.env.SH_TRACE_ONLY==='1'?'PASS image dots, pending status, compact stacks, view and edit on simulated devices':'PASS image reply: manual mode, dots, stacked gallery, pinch/zoom, native save, alpha mask + undo, confirmed retry and uncertain stop')
  } finally { await browser.close(); server.close() }
})().catch(error=>{console.error(error);process.exit(1)})
