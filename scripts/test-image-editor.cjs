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
          const input={action:edit?'edit':'generate',prompt:edit?text.split(']\n').at(-1):'整理后的糖果色贴纸提示',...(edit?{source:1}:{})}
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
          await new Promise(resolve=>setTimeout(resolve,950))
          if(window.imageError) throw new Error(window.imageError)
          return {images:Array.from({length:msg.n},(_, i)=>raster(i?'#52e1b8':'#775df4'))}
        }
        if(msg.op==='location')return{status:'denied'}
        return true
      }}}}
    })
    return {page,errors}
    }
    const {page,errors}=await makePage()
    await page.goto(origin)
    const input=page.getByPlaceholder('请输入消息')
    await input.fill('/图像生成 糖果色贴纸')
    await input.press('Enter')
    const ready=page.locator('[data-image-job-state=complete]')
    const open=async()=>ready.first().getByRole('button',{name:'查看图片 (1)',exact:true}).click()
    const dialog=page.getByRole('dialog')
    const draw=async (stage,x,y,ex,ey)=>{
      const canvas=await stage.locator('canvas').boundingBox()
      assert(canvas && canvas.width > 140 && canvas.height > 90)
      await page.mouse.move(canvas.x+canvas.width*x,canvas.y+canvas.height*y)
      await page.mouse.down()
      await page.mouse.move(canvas.x+canvas.width*ex,canvas.y+canvas.height*ey,{steps:9})
      await page.mouse.up()
    }
    const getOps=()=>page.evaluate(()=>window.ops.filter(msg=>msg.op==='magpieImageRun').map(({mask,...msg})=>({...msg,mask:!!mask})))
    await open()
    await dialog.getByRole('button',{name:'标注',exact:true}).click()
    const markup=dialog.locator('[data-image-editor-mode=markup]')
    const bounds=await markup.boundingBox()
    assert.deepEqual([bounds.width,bounds.height],[390,844], 'editor should cover viewport')
    const markConfirm=markup.getByRole('button',{name:'确认标注',exact:true})
    assert.equal(await markConfirm.isDisabled(),true)
    await markup.getByRole('button',{name:'形状',exact:true}).click()
    for (const name of ['直线','箭头','矩形','椭圆','三角形','菱形','星形','心形']) {
      await markup.getByRole('button',{name,exact:true}).waitFor()
    }
    if(out) await page.screenshot({path:path.join(out,'image-editor-shapes.png')})
    await markup.getByRole('button',{name:'矩形',exact:true}).click()
    await markup.getByRole('button',{name:'颜色 3',exact:true}).click()
    await draw(markup,.20,.23,.43,.45)
    assert.equal(await markConfirm.isDisabled(),false)
    await markup.getByRole('button',{name:'撤销',exact:true}).click()
    assert.equal(await markConfirm.isDisabled(),true)
    await draw(markup,.20,.23,.43,.45)
    if(out) await page.screenshot({path:path.join(out,'image-editor-markup.png')})
    await markConfirm.click()
    await markup.getByLabel('描述你想修改的内容').fill('把标注内改为蓝色')
    await markup.getByRole('button',{name:'发送修改',exact:true}).click()
    await ready.nth(1).waitFor()
    assert.equal((await getOps())[1].mask,true)
    const markedTurn=page.locator('[data-conversation-message]').filter({hasText:'把标注内改为蓝色'})
    const markedThumb=markedTurn.locator('img[alt^="image-reference."]')
    await markedThumb.first().waitFor()
    assert.equal(await markedThumb.count(),1,'only the annotated reference is displayed')
    const markedDistinct=await markedThumb.evaluate(async img=>{
      const toBytes=async source=>{
        const decoded=typeof source==='string'?new Image():source
        if(typeof source==='string') decoded.src=source
        await decoded.decode()
        const c=document.createElement('canvas');c.width=decoded.naturalWidth;c.height=decoded.naturalHeight
        const ctx=c.getContext('2d');ctx.drawImage(decoded,0,0)
        return ctx.getImageData(0,0,c.width,c.height).data
      }
      const shown=await toBytes(img)
      const original=await toBytes(window.ops.filter(msg=>msg.op==='magpieImageRun')[1].source)
      return shown.length!==original.length || shown.some((v,i)=>v!==original[i])
    })
    assert(markedDistinct,'annotated preview is not the clean request original')
    const sample=await page.evaluate(async()=>{
      const req=window.ops.filter(msg=>msg.op==='magpieImageRun')[1]
      const bitmap=new Image(); bitmap.src=req.mask; await bitmap.decode()
      const canvas=document.createElement('canvas'); canvas.width=bitmap.width; canvas.height=bitmap.height
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0)
      return [ctx.getImageData(240,170,1,1).data[3],ctx.getImageData(1,1,1,1).data[3],bitmap.width,bitmap.height]
    })
    assert.deepEqual(sample,[0,255,768,512],'shape fills matching full-size alpha mask; unmarked pixels opaque')
    await open()
    await dialog.getByRole('button',{name:'移除',exact:true}).click()
    const remove=dialog.locator('[data-image-editor-mode=remove]')
    const send=remove.getByRole('button',{name:'发送',exact:true})
    assert.equal(await send.isDisabled(),true)
    const slider=remove.getByRole('slider',{name:'画笔粗细'})
    await slider.press('End')
    assert.equal(await slider.inputValue(),'22')
    await draw(remove,.49,.73,.55,.76)
    if(out) await page.screenshot({path:path.join(out,'image-editor-remove.png')})
    await send.click()
    await ready.nth(2).waitFor()
    let ops=await getOps()
    assert.equal(ops[2].mask,true)
    assert.match(ops[2].prompt,/移除标记区域/)
    const region=ops[2].region
    assert(Array.isArray(region) && region[0] < 500 && region[2] < 700 && region[1] > 600 && region[3] > 750,
      'region must describe the bottom-center stroke in upper-left coordinates')
    const removalPixels=await page.evaluate(async()=>{
      const req=window.ops.filter(msg=>msg.op==='magpieImageRun')[2]
      const bitmap=new Image(); bitmap.src=req.mask; await bitmap.decode()
      const canvas=document.createElement('canvas'); canvas.width=bitmap.width; canvas.height=bitmap.height
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0)
      return [ctx.getImageData(394,378,1,1).data[3],ctx.getImageData(646,378,1,1).data[3],ctx.getImageData(394,110,1,1).data[3]]
    })
    assert.deepEqual(removalPixels,[0,255,255],'bottom-center is transparent; bottom-right and upper-center are untouched')

    await open()
    const resizeButton=dialog.getByRole('button',{name:'调整大小',exact:true})
    await resizeButton.click()
    const resize=dialog.locator('[data-image-ratio-list]')
    await resize.waitFor()
    assert.equal(await resize.getByRole('button').count(),5)
    assert.equal(await dialog.locator('[data-image-editor-mode]').count(),0,'ratio stays on the current image')
    assert.equal(await dialog.getByRole('img',{name:'生成的图片'}).count(),1)
    assert.equal((await getOps()).length,3,'opening list does not send a request')
    assert.deepEqual(await resize.getByRole('button').allTextContents(),['宽屏 (16:9)','横向 (4:3)','竖屏 (9:16)','纵向 (3:4)','方形 (1:1)'])
    if(out) await page.screenshot({path:path.join(out,'image-ratio-iphone.png')})
    await resize.getByRole('button',{name:'宽屏 (16:9)',exact:true}).click()
    await resize.waitFor({state:'hidden'})
    assert.equal((await getOps()).length,3,'choosing a ratio does not send until confirmed')
    await dialog.getByRole('button',{name:'按 16:9 生成',exact:true}).click()
    await ready.nth(3).waitFor()
    ops=await getOps()
    assert.equal(ops[3].mask,false)
    assert.equal(ops[3].size,'16:9')
    const latestThumb=page.locator('[data-conversation-message] img[alt^="image-reference."]').last()
    assert(await latestThumb.evaluate(async img=>{
      const toBytes=async source=>{
        const decoded=typeof source==='string'?new Image():source
        if(typeof source==='string') decoded.src=source
        await decoded.decode()
        const c=document.createElement('canvas');c.width=decoded.naturalWidth;c.height=decoded.naturalHeight
        const ctx=c.getContext('2d');ctx.drawImage(decoded,0,0)
        return ctx.getImageData(0,0,c.width,c.height).data
      }
      const shown=await toBytes(img)
      const original=await toBytes(window.ops.filter(msg=>msg.op==='magpieImageRun')[3].source)
      return shown.length===original.length && shown.every((v,i)=>v===original[i])
    }),'whole-image edit attaches its selected original')
    assert.deepEqual(errors,[])
    if(out) {
      const wide=(await makePage(true)).page
      await wide.goto(origin)
      const tabletInput=wide.getByPlaceholder('请输入消息')
      await tabletInput.fill('/图像生成 糖果色贴纸')
      await tabletInput.press('Enter')
      await wide.getByRole('button',{name:'查看图片 (1)',exact:true}).click()
      await wide.getByRole('button',{name:'调整大小',exact:true}).click()
      const wideRatio=wide.getByRole('dialog').locator('[data-image-ratio-list]')
      const pop=await wideRatio.boundingBox()
      assert(pop && pop.width<300 && pop.x>=0 && pop.x+pop.width<=1024)
      if(out) await wide.screenshot({path:path.join(out,'image-ratio-ipad.png')})
      await wide.getByRole('button',{name:'调整大小',exact:true}).click()
      await wide.getByRole('button',{name:'标注',exact:true}).click()
      const wideStage=wide.getByRole('dialog').locator('[data-image-editor-mode=markup]')
      const large=await wideStage.boundingBox()
      assert.deepEqual([large.width,large.height],[1024,768])
      await wideStage.getByRole('button',{name:'形状',exact:true}).click()
      await wideStage.getByRole('button',{name:'椭圆',exact:true}).click()
      await wideStage.getByRole('button',{name:'颜色 6',exact:true}).click()
      const box=await wideStage.locator('canvas').boundingBox()
      await wide.mouse.move(box.x+box.width*.08,box.y+box.height*.07)
      await wide.mouse.down()
      await wide.mouse.move(box.x+box.width*.30,box.y+box.height*.43,{steps:12})
      await wide.mouse.up()
      await wideStage.getByRole('button',{name:'确认标注',exact:true}).click()
      const prompt=wideStage.getByLabel('描述你想修改的内容')
      await prompt.fill('把圈中的花朵贴纸改成浅蓝色，保留透明背景。')
      await prompt.blur()
      await wide.screenshot({path:path.join(out,'image-editor-markup-ipad.png')})
    }
    console.log('PASS fullscreen editor: 8 shapes, color, undo, full-resolution PNG alpha mask, remove prompt + slider, resize ratio')
  } finally { await browser.close(); server.close() }
})().catch(error=>{console.error(error);process.exit(1)})
