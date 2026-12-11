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
          const narration=JSON.stringify(body.messages).includes('[App image tool result:') && !body.tools?.some(t=>t.name==='shuheng_image'||t.name==='shuheng_web_search')
          if(!narration && !body.tools?.some(t=>t.name==='shuheng_image')) throw Error('planner tool missing')
          const content=body.messages.filter(t=>t.role==='user').at(-1).content
          const text=typeof content==='string'?content:content.map(x=>x.text??'').join(' ')
          const edit=body.system.includes('pinned image #1')
          const input={action:edit?'edit':'generate',prompt:edit?text.split(']\n').at(-1):'整理后的糖果色贴纸提示',...(edit?{source:1}:{n:2})}
          const id=msg.id
          setTimeout(()=>{
            const frames=narration?[{type:'message_start',message:{id,model:'deepseek-flash'}},
              {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
              {type:'content_block_delta',index:0,delta:{type:'text_delta',text:'图片处理完成。'}},
              {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}]:[{type:'message_start',message:{id,model:'deepseek-flash'}},
              {type:'content_block_start',index:0,content_block:{type:'tool_use',id:'tc',name:'shuheng_image',input}},
              {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}]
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
    const assertFit=async(page,w,h)=>{
      const stage=page.locator('dialog[open] [data-photo-stage]')
      const image=stage.locator('img')
      await page.waitForFunction(()=>{
        const el=document.querySelector('dialog[open] [data-photo-stage] img')
        return el && el.offsetWidth>0 && el.style.transform.endsWith('scale(1)')
      })
      const frame=await stage.boundingBox()
      const fit=await image.boundingBox()
      assert(frame && fit)
      assert.equal((await page.locator('dialog[open]').boundingBox()).width,w)
      assert.equal((await page.locator('dialog[open]').boundingBox()).height,h)
      assert(fit.x>=frame.x-1 && fit.y>=frame.y-1 && fit.x+fit.width<=frame.x+frame.width+1 && fit.y+fit.height<=frame.y+frame.height+1)
      const natural=await image.evaluate(el=>el.naturalWidth/el.naturalHeight)
      assert(Math.abs(fit.width/fit.height-natural)<.005,'original image must retain aspect')
      assert(Math.abs(fit.width-frame.width)<=1 || Math.abs(fit.height-frame.height)<=1,'use available stage, not tiny native size')
      return {stage,image,frame,fit}
    }
    for(const wide of [false,true]){
      const {page,errors}=await makePage(wide)
      await page.goto(origin)
      const input=page.getByPlaceholder('请输入消息')
      await input.fill('/图像生成 2张 糖果色贴纸')
      await input.press('Enter')
      await page.getByText('图片处理完成。',{exact:true}).first().waitFor({timeout:8000})
      const gallery=page.getByRole('dialog',{name:'查看图片'})
      await page.getByRole('button',{name:'查看图片 (2)',exact:true}).click()
      for(const [w,h] of wide?[[768,1024],[1024,768]]:[[390,844],[844,390]]){
        await page.setViewportSize({width:w,height:h})
        await page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,[w,h])
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
        const {stage,image,frame,fit}=await assertFit(page,w,h)
        for(let i=0;i<6;i++) await stage.hover({position:{x:frame.width/2,y:frame.height/2}}).then(()=>page.mouse.wheel(0,-75))
        await page.waitForFunction(()=>{
          const el=document.querySelector('dialog[open] [data-photo-stage] img')
          return el && el.offsetWidth>0 && el.getBoundingClientRect().width/el.offsetWidth>2
        })
        // Compare the translate components, not the image rect: queued wheel
        // events can still change its scale independently of the pan.
        const transform=()=>image.evaluate(el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).toJSON())
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
        const before=await transform()
        const x=Math.round(frame.x+frame.width/2),y=Math.round(frame.y+frame.height/2)
        const touch=await page.context().newCDPSession(page)
        const move = async(sign) => {
          await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:201,x,y}]})
          for(let step=1;step<=8;step++){
            await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:201,x:x+sign*8*step,y:y+sign*4*step}]})
            await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>done())))
          }
          await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
          await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>done())))
          const after=await transform()
          return Math.abs(after.m41-before.m41)>9 || Math.abs(after.m42-before.m42)>9
        }
        assert((await move(1)) || (await move(-1)), 'zoomed touch stage must pan on an overflowing axis')
        await touch.detach()
        if(out) await page.screenshot({path:path.join(out,'image-'+w+'x'+h+'.png')})
      }
      await gallery.getByRole('button',{name:'关闭',exact:true}).click()
      if(!wide) {
        const edit = async (marked) => {
          await page.getByRole('button',{name:'查看图片 (2)',exact:true}).click()
          await gallery.getByRole('button',{name:'编辑这张图片'}).click()
          const editor=page.getByRole('dialog',{name:'编辑图片'})
          if(marked) {
            await editor.getByRole('button',{name:'标记局部',exact:true}).click()
            const box=await editor.locator('canvas').boundingBox()
            await page.mouse.move(box.x+box.width*.4,box.y+box.height*.5)
            await page.mouse.down()
            await page.mouse.move(box.x+box.width*.61,box.y+box.height*.55,{steps:8})
            await page.mouse.up()
          }
          await editor.getByLabel('描述你想修改的内容').fill(marked?'编辑绘制区域':'编辑整张图')
          await editor.getByRole('button',{name:'发送修改'}).click()
          await page.locator('[data-image-job-state=complete]').nth(marked?2:1).waitFor({timeout:8000})
          await page.getByText('图片处理完成。',{exact:true}).nth(marked?2:1).waitFor({timeout:8000})
        }
        await edit(false)
        await edit(true)
        const refs=page.getByRole('button',{name:'image-reference.png',exact:true})
        assert.equal(await refs.count(),2)
        const viewer=page.locator('dialog[data-attachment-viewer][open]')
        for(let i=0;i<2;i++){
          await refs.nth(i).click()
          const {image,fit}=await assertFit(page,844,390)
          await viewer.getByRole('button',{name:'放大',exact:true}).click()
          assert((await image.boundingBox()).width>fit.width)
          await viewer.getByRole('button',{name:'重置缩放',exact:true}).click()
          await viewer.getByRole('button',{name:'分享',exact:true}).click()
          await viewer.getByRole('button',{name:'保存图片',exact:true}).click()
          await viewer.getByText('图像已保存到照片').waitFor()
          await viewer.getByRole('button',{name:'关闭',exact:true}).click()
        }
        const originals=await page.evaluate(()=>window.ops.filter(x=>x.op==='exportGeneratedImage'||x.op==='saveGeneratedImage').map(x=>x.dataUrl))
        assert.equal(originals.length,4)
        assert.equal(originals[0],originals[1])
        assert.equal(originals[2],originals[3])
        assert.notEqual(originals[0],originals[2],'whole edit and marked preview export the independently selected attachment')
      }
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS generated image complete fit, 2x+ zoom and pan, four phone/tablet orientations; independently view, zoom, share and save whole and marked edit attachments')
  } finally { await browser.close(); server.close() }
})().catch(error=>{console.error(error);process.exit(1)})
