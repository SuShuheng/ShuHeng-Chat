const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')
const [root,executablePath]=process.argv.slice(2)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname
  const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname))
  if(!file.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(file))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream'})
  fs.createReadStream(file).pipe(res)
})
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    for(const mode of ['select-one','bad-selection','no-selection','single-batch','failed-later-batch']){
      const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN'})
      const errors=[]
      page.on('pageerror',e=>errors.push(String(e)))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(mode=>{
        const raster=color=>{
          const c=document.createElement('canvas'); c.width=768; c.height=512
          const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,c.width,c.height)
          return {dataUrl:c.toDataURL(),width:c.width,height:c.height}
        }
        const readBody=req=>JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
        const stream=(id,block,stop,text)=>{
          const events=[{type:'message_start',message:{id,model:'deepseek-flash'}},{type:'content_block_start',index:0,content_block:block},
            ...(text?[{type:'content_block_delta',index:0,delta:{type:'text_delta',text}}]:[]),
            {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:stop}},{type:'message_stop'}]
          const bytes=new TextEncoder().encode(events.map(v=>'data: '+JSON.stringify(v)+'\n\n').join(''))
          setTimeout(()=>{
            window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
            window.seekDeckReceive({type:'data',id,data:btoa(String.fromCharCode(...bytes))})
            window.seekDeckReceive({type:'end',id})
          },20)
        }
        const tool=(id,name,input)=>stream(id,{type:'tool_use',id:'t'+id,name,input},'tool_use')
        window.log={plans:[],jobs:[],requests:[]}
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>{
          if(msg.op==='status')return {ready:true,officialKeyReady:true,registry:true,epoch:'mock',mode:'official',model:'deepseek-flash',format:'messages'}
          if(msg.op==='location')return {status:'denied'}
          if(msg.op==='modelConnections')return {connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
            {id:'magpie',kind:'magpie',label:'Magpie',base:'https://gateway.example/v1',format:'completions',hasKey:true},
          ],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
          if(msg.op==='magpieImageRun'){
            window.log.jobs.push(msg.prompt)
            if(mode==='failed-later-batch' && window.log.jobs.length===2) throw Error('image-quota')
            const colors=window.log.jobs.length===1?['#f11','#e92']:['#19c','#5b2']
            return {images:colors.map(raster)}
          }
          if(msg.op==='request'){
            const body=readBody(msg), name=msg.id
            const candidate=JSON.stringify(body.messages).includes('[App image tool result:')
            const tools=body.tools?.map(t=>t.name)??[]
            if(!candidate&&!tools.includes('shuheng_image')){
              stream(name,{type:'text',text:''},'end_turn','测试标题')
              return true
            }
            window.log.requests.push({body,tools})
            if(window.log.jobs.length < (mode==='single-batch'?1:2)){
              if(!tools.includes('shuheng_image'))throw Error('generation tool missing')
              tool(name,'shuheng_image',{action:'generate',prompt:'batch '+(window.log.jobs.length+1),n:2})
            }else if(mode==='select-one'||mode==='single-batch'||mode==='bad-selection'){
              if(!tools.includes('shuheng_select_images'))throw Error('selection tool missing')
              tool(name,'shuheng_select_images',{
                ids:mode==='bad-selection'?[1,5]:mode==='single-batch'?[2]:[4],
                answer:'最终选择了一张合适的图。'
              })
            }else stream(name,{type:'text',text:''},'end_turn','最后一批图片已返回。')
            return true
          }
          return true
        }}}}
      },mode)
      await page.goto(origin)
      const input=page.getByPlaceholder('请输入消息')
      await input.fill(mode==='single-batch'?'/图像生成 画两张猫。':'/图像生成 先画第一批猫，再画第二批猫，分别比较这些候选。')
      await input.press('Enter')
      const expected = {'select-one':[3],'bad-selection':[2,3],'no-selection':[2,3],'single-batch':[1],'failed-later-batch':[0,1]}[mode]
      const session=async()=>await page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{const q=indexedDB.open('chat-demo');q.onerror=()=>reject(q.error);q.onsuccess=()=>resolve(q.result)})
        const txn=db.transaction('sessions','readonly')
        const qs=txn.objectStore('sessions').getAll()
        const sessions=await new Promise((resolve,reject)=>{qs.onsuccess=()=>resolve(qs.result);qs.onerror=()=>reject(qs.error)})
        db.close()
        return sessions.flatMap(s=>s.messages).find(m=>m.role==='assistant' && m.status==='done' && Array.isArray(m.selectedImageIndices))
      })
      let done
      for(let i=0;i<75&&!done;i++){await page.waitForTimeout(125);done=await session()}
      assert(done,mode+' terminal selection must be persisted')
      assert.deepEqual(done.selectedImageIndices,expected,mode)
      assert.equal((done.earlierImageJobs??[]).flatMap(x=>x.images).length,mode==='single-batch'?0:2)
      assert.equal(done.imageJob.images.length,mode==='failed-later-batch'?0:2,'all returned candidates retained in trace')
      if(mode==='failed-later-batch')assert.equal(done.imageJob.state,'failed')
      if(mode==='select-one'||mode==='single-batch')assert(done.blocks.some(b=>b.type==='text'&&b.text.includes('最终选择')))
      const log=await page.evaluate(()=>window.log)
      assert.equal(log.jobs.length,mode==='single-batch'?1:2,'selecting final images never generates another image')
      assert(log.requests.at(-1).tools.includes('shuheng_select_images'))
      assert.match(JSON.stringify(log.requests.at(-1).body.messages),/Image tool output IDs: 1, 2/)
      if(mode!=='single-batch'&&mode!=='failed-later-batch')assert.match(JSON.stringify(log.requests.at(-1).body.messages),/Image tool output IDs: 3, 4/)
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS image delivery selection: multi-batch pick, invalid and missing selection fallback to latest batch, single-batch pick, later failed batch fallback, all tool results retained')
  } finally { await browser.close(); server.close() }
})().catch(error=>{console.error(error);process.exit(1)})
