const { chromium, webkit } = require('playwright-core')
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
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const engine=process.env.SVG_WEBKIT==='1'?'webkit':'chromium'
  if(out)fs.mkdirSync(out,{recursive:true})
  const browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    for(const [name,width,height] of [['iPhone',390,844],['iPad',1024,768],['Android',412,915]]){
    const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',colorScheme:name==='iPad'?'light':'dark',
      isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 ('+name+') AppleWebKit/605.1.15'})
    page.setDefaultTimeout(6000)
    const shot=label=>out&&page.screenshot({path:path.join(out,name+'-'+label+'.png')})
    const errors=[],unexpected=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',r=>{
      if(r.request().url().startsWith(origin+'/')||r.request().url().startsWith('data:'))return r.continue()
      unexpected.push(r.request().url())
      return r.abort()
    })
    await page.addInitScript(name=>{
      if(name==='Android'){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=412}
      localStorage.setItem('chat-demo:locale','zh-CN')
      const model='deepseek-flash'
      window.ops=[]
      window.bridgeRequests=[]
      window.started=0
      window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
        if(req.op==='status')return {ready:true,officialKeyReady:true,epoch:'fixture',mode:'official',model,format:'messages'}
        if(req.op==='location')return {status:'denied'}
        if(req.op.startsWith('code')||['exportGeneratedImage','saveGeneratedImage'].includes(req.op)){window.ops.push(req);return true}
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
        if(body.system?.includes('"tool":"shuheng_check_render"')){
          setTimeout(()=>{start();delta('把三个星球放在平行的轨道上，用不同的颜色区分。');end()},15)
          return true
        }
        if(body.system?.includes('"tool":"shuheng_write_render"')){
          const hit=body.system.match(/"id":"([^"]+)","kind":"svg","draft":true/)
          if(!hit)throw Error('missing SVG draft ID in tool receipt')
          window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
          emit([{type:'message_start',message:{id,model}},
            {type:'content_block_start',index:0,content_block:{type:'tool_use',name:'shuheng_check_render',id:'fixture_svg_check',input:{id:hit[1],mode:'offline'}}},
            {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}])
          window.seekDeckReceive({type:'end',id})
          return true
        }
        if(!body.tools?.some(tool=>tool.name==='shuheng_write_render'))throw Error('render tool must be offered')
        window.bridgeRequests.push({id})
        window.submitSVG=source=>{
          window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
          emit([{type:'message_start',message:{id,model}},
            {type:'content_block_start',index:0,content_block:{type:'tool_use',name:'shuheng_write_render',id:'fixture_svg_'+window.started,input:{kind:'svg',source}}},
            {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}])
          window.seekDeckReceive({type:'end',id})
        }
        window.started++
        return true
      }}}}
    },name)
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160" onload="alert(1)">'+
      '<title>星球轨迹</title><defs><linearGradient id="sky"><stop stop-color="#111b45"/><stop offset="1" stop-color="#32235b"/></linearGradient></defs>'+
      '<rect width="320" height="160" fill="url(#sky)" rx="12"/><path d="M24 40 H296 M24 80 H296 M24 120 H296" stroke="#968bcf" opacity=".38"/>'+
      '<style>@keyframes glide{from{transform:translateX(0px)}to{transform:translateX(240px)}} .mint{animation:glide 2s linear infinite}</style>'+
      '<circle r="13" cx="40" cy="40" fill="#fb6951"><animate attributeName="cx" from="40" to="280" dur="2s" repeatCount="indefinite"/>'+
      '<animate attributeName="href" values="https://bad.invalid;#secret" dur="1s"/><animate attributeName="fill" to="url(https://bad.invalid)" dur="1s"/></circle>'+
      '<circle r="10" class="mint" cx="40" cy="80" fill="#49e8ae"/>'+
      '<g><animateTransform attributeName="transform" type="translate" from="0 0" to="-240 0" dur="2s" repeatCount="indefinite"/>'+
      '<circle r="8" cx="280" cy="120" fill="#f4cd4f"/></g><script>alert(1)</script><image href="https://bad.invalid"/>'+
      '<animate attributeName="width" to="88888" dur="1s"/><rect style="mask:image-set(&quot;https://bad.invalid&quot; 1x)"/>'+
      '<animate attributeName="x" from="1" to="2" begin="click" dur="1s"/><animate attributeName="style" to="a" dur="1s"/>'+
      '<foreignObject/><set attributeName="onload" to="invalid"/></svg>'
    await page.goto(origin)
    const composer=page.locator('textarea:visible').first()
    await composer.fill('用 SVG 做一个三颗星球沿轨道运行的动画。')
    await composer.press('Enter')
    await page.waitForFunction(()=>window.started===1)
    await page.evaluate(source=>window.submitSVG(source),svg)
    const card=page.locator('[data-testid=code-artifact][data-kind=svg]').last()
    const img=card.getByRole('img',{name:'SVG 预览图'})
    await img.waitFor()
    const uri=await img.getAttribute('src')
    const clean=decodeURIComponent(uri.slice(uri.indexOf(',')+1))
    assert.doesNotMatch(clean,/script|foreignObject|onload|bad\.invalid|<set\b|attributeName="(?:style|href|width|x)"/i)
    assert.match(clean,/<animateTransform/)
    assert.match(clean,/<animate /)
    assert.match(clean,/@keyframes glide/)
    assert.match(clean,/animation-name:glide/)
    assert.equal(await card.locator('svg animate').count(),0)
    const menu=async()=>{await card.getByRole('button',{name:'分享',exact:true}).click();await page.getByRole('menu').waitFor()}
    const choose=title=>page.getByRole('menuitem',{name:title,exact:true}).click()
    await page.waitForTimeout(320)
    await shot('animation')
    await menu();await shot('menu')
    await choose('分享 GIF')
    const dialog=page.getByRole('dialog',{name:'正在导出 GIF'})
    await dialog.waitFor()
    await shot('progress')
    await page.waitForFunction(()=>window.ops.some(x=>x.op==='exportGeneratedImage'),null,{timeout:20000})
    const result=await page.evaluate(()=>window.ops.find(x=>x.op==='exportGeneratedImage').dataUrl)
    assert.match(result,/^data:image\/gif;base64,R0lGODlh/)
    const raw=Buffer.from(result.split(',')[1],'base64')
    assert(raw.length<8*1024*1024&&raw.at(-1)===59)
    assert.equal(raw.readUInt16LE(6),640)
    assert.equal(raw.readUInt16LE(8),320)
    if(out)fs.writeFileSync(path.join(out,name+'.gif'),raw)
    if(engine==='chromium'){
      const stats=await page.evaluate(async data=>{
        const bytes=Uint8Array.from(atob(data.split(',')[1]),ch=>ch.charCodeAt(0))
        const dec=new ImageDecoder({data:bytes,type:'image/gif'})
        await dec.tracks.ready
        const frames=dec.tracks.selectedTrack.frameCount
        const c=document.createElement('canvas');c.width=640;c.height=320
        const ctx=c.getContext('2d',{willReadFrequently:true})
        const samples=[]
        for(let frameIndex=0;frameIndex<frames;frameIndex++){
          const {image}=await dec.decode({frameIndex})
          ctx.drawImage(image,0,0);image.close()
          const centers=[80,160,240].map((y,row)=>{
            const rgba=ctx.getImageData(0,y,640,1).data
            const hits=[]
            for(let p=0;p<640;p++){
              const r=rgba[p*4],g=rgba[p*4+1]
              if(row===0?r>180&&g<160:row===1?g>180&&r<130:r>180&&g>160)hits.push(p)
            }
            return hits.length?Math.round((hits[0]+hits.at(-1))/2):-1
          })
          samples.push(centers)
        }
        dec.close()
        return samples
      },result)
      assert.equal(stats.length,25)
      for(const [frame,centers] of stats.entries()){
        const x=80+480*frame/stats.length
        assert.ok(Math.abs(centers[0]-x)<4&&Math.abs(centers[1]-x)<4&&Math.abs(centers[2]-(640-x))<4,JSON.stringify(stats))
      }
    }
    await menu();await choose('保存 GIF')
    await page.waitForFunction(()=>window.ops.some(x=>x.op==='saveGeneratedImage'),null,{timeout:20000})
    const saved=await page.evaluate(()=>window.ops.find(x=>x.op==='saveGeneratedImage').dataUrl)
    const savedBytes=Buffer.from(saved.split(',')[1],'base64')
    assert.equal(savedBytes.readUInt32LE(6),raw.readUInt32LE(6))
    assert.equal(savedBytes.at(-1),59)
    assert.equal(savedBytes.includes('NETSCAPE2.0'),true)
    if(out)fs.writeFileSync(path.join(out,name+'-saved.gif'),savedBytes)
    await menu();await choose('分享 PNG')
    await page.waitForFunction(()=>window.ops.some(x=>x.name==='preview.png'))
    await menu();await choose('分享 SVG')
    await page.waitForFunction(()=>window.ops.some(x=>x.name==='preview.svg'))
    assert.equal(await page.evaluate(()=>window.ops.find(x=>x.name==='preview.svg').text),clean)
    await menu();await choose('分享 GIF')
    await dialog.getByRole('button',{name:'取消'}).click()
    await dialog.waitFor({state:'detached'})
    await page.waitForTimeout(400)
    assert.equal(await page.evaluate(()=>window.ops.filter(x=>x.op==='exportGeneratedImage').length),1)
    await composer.fill('再给我一张静态 SVG。')
    await composer.press('Enter')
    await page.waitForFunction(()=>window.started===2)
    await page.evaluate(source=>window.submitSVG(source),'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#e93"/></svg>')
    await page.waitForFunction(()=>document.querySelectorAll('[data-testid=code-artifact][data-kind=svg]').length===2)
    await img.waitFor()
    await menu()
    assert.equal(await page.getByRole('menuitem',{name:/GIF/}).count(),0)
    assert.equal(await page.getByRole('menuitem',{name:'分享 PNG'}).count(),1)
    assert.deepEqual(errors,[])
    assert.deepEqual(unexpected,[])
    console.log('PASS '+engine+' '+name+': preview, sanitized motion, GIF share and save, cancellation, SVG/PNG')
    await page.close()
    }
  } finally {await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
