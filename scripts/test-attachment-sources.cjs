const assert = require('node:assert/strict')
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const [root,executablePath,shots] = process.argv.slice(2)
const assets=path.resolve(root)
const mimes={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png',
  '.svg':'image/svg+xml','.woff2':'font/woff2'}
const server=http.createServer((req,res)=>{
  const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'))
  if(!file.startsWith(assets+path.sep)||!fs.existsSync(file))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':mimes[path.extname(file)]??'application/octet-stream'})
  fs.createReadStream(file).pipe(res)
})
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
;(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await chromium.launch({executablePath,headless:true})
 try{
  for(const device of [
   {name:'iPhone',viewport:{width:390,height:844},isMobile:true,android:false},
   {name:'iPad',viewport:{width:1024,height:768},isMobile:false,android:false},
   {name:'Android',viewport:{width:393,height:873},isMobile:true,android:true},
  ]){
   const {name,viewport,isMobile,android}=device
   const page=await browser.newPage({viewport,isMobile,hasTouch:true,locale:'zh-CN'})
   page.setDefaultTimeout(12000)
   await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
   await page.addInitScript(({android,png})=>{
    window.seekDeckAndroid=android
    localStorage.setItem('chat-demo:locale','zh-CN')
    const b={connectionId:'fixture',modelId:'vision-model'}
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:b,favorites:[b],
      directory:{fixture:[{id:'vision-model',supportsVision:true}]},manual:{},efforts:{}}))
    const pdf = '%PDF-1.4\n'+ 'x'.repeat(220000)
    const fixtures={
      camera:[{name:'Camera-example.png',type:'image/png',bytes:atob(png)}],
      photos:[{name:'Photo-example.png',type:'image/png',bytes:atob(png)}],
      files:[{name:'Document-example.pdf',type:'application/pdf',bytes:pdf},
        {name:'File-image.png',type:'image/png',bytes:atob(png)}]
    }
    const entries=new Map()
    window.attachmentQa={calls:[],chunks:[],released:[],deny:false,cancel:false,corrupt:false,oversized:false,cancelled:[]}
    const qa=window.attachmentQa
    window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
      if(req.op==='status') return {attachmentSources:true,ready:true,registry:true,officialKeyReady:false,
        mode:'custom',format:'completions',model:b.modelId,epoch:'fixture'}
      if(req.op==='modelConnections')return {legacy:b,connections:[
        {id:'fixture',kind:'custom',format:'completions',label:'Fixture',hasKey:true,base:'https://example.test'}]}
      if(req.op==='pickAttachment'){
        qa.calls.push({source:req.source,accept:req.accept})
        if(qa.deny)throw new Error('attachment-camera-denied')
        if(qa.cancel)return {files:[]}
        return {files:fixtures[req.source].map(file=>{
          const id=crypto.randomUUID()
          entries.set(id,file.bytes)
          return {id,name:file.name,type:file.type,size:qa.oversized?13*1024*1024:file.bytes.length}
        })}
      }
      if(req.op==='readAttachmentChunk'){
        qa.chunks.push({offset:req.offset,length:req.length})
        return {data:qa.corrupt?'bad':btoa(entries.get(req.id).slice(req.offset,req.offset+req.length))}
      }
      if(req.op==='releaseAttachment'){
        entries.delete(req.id);qa.released.push(req.id);return true
      }
      if(req.op==='cancelAttachment'){qa.cancelled.push(req.requestId);return true}
      if(req.op==='prepareVisionFile')return req.kind==='pdf'?{text:'Test document body'}:{images:[png]}
      if(req.op==='request')throw new Error('Attachment tests must not send a chat request')
      return {status:'denied'}
    }}}}
   },{android,png})
   await page.goto(origin)
   const trigger=page.getByRole('button',{name:'上传文件',exact:true})
   await trigger.waitFor()
   await trigger.click()
   const menu=page.getByRole('menu',{name:'上传文件'})
   await menu.waitFor()
   assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['拍照','相册','文件'])
   if(shots&&!android){fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,name+'-attachment-menu.png')})}
   await page.keyboard.press('Escape')
   await menu.waitFor({state:'hidden'})
   async function choose(label){await trigger.click();await menu.getByRole('menuitem',{name:label}).click()}
   await choose('拍照')
   await page.locator('[title="Camera-example.png"], [aria-label*="Camera-example.png"]').first().waitFor()
   await choose('相册')
   await page.locator('[title="Photo-example.png"], [aria-label*="Photo-example.png"]').first().waitFor()
   await choose('文件')
   await page.locator('[title="Document-example.pdf"], [aria-label*="Document-example.pdf"]').first().waitFor()
   await page.locator('[title="File-image.png"], [aria-label*="File-image.png"]').first().waitFor()
   const result=await page.evaluate(()=>window.attachmentQa)
   assert.deepEqual(result.calls.map(x=>x.source),['camera','photos','files'])
   assert.equal(result.calls[0].accept,'image/*')
   assert.equal(result.calls[1].accept,'image/*')
   assert.ok(result.calls[2].accept.includes('.pdf')&&result.calls[2].accept.includes('.png'))
   assert.ok(result.chunks.some(x=>x.offset===192*1024))
   assert.equal(result.released.length,4)
   await page.evaluate(()=>{window.attachmentQa.cancel=true})
   await choose('相册')
   await trigger.waitFor()
   await page.evaluate(()=>{window.attachmentQa.cancel=false;window.attachmentQa.deny=true})
   await choose('拍照')
   await page.getByText(/相机权限未开启/).waitFor()
   await page.evaluate(()=>{window.attachmentQa.deny=false;window.attachmentQa.corrupt=true})
   await choose('文件')
   await page.getByText(/无法读取附件/).waitFor()
   assert.equal(await page.evaluate(()=>window.attachmentQa.released.length),6)
   await page.evaluate(()=>{window.attachmentQa.corrupt=false;window.attachmentQa.oversized=true})
   const reads=await page.evaluate(()=>window.attachmentQa.chunks.length)
   await choose('文件')
   await page.waitForFunction(()=>window.attachmentQa.released.length===8)
   assert.equal(await page.evaluate(()=>window.attachmentQa.chunks.length),reads,'oversize batch rejected before first chunk')
   assert.ok(await page.evaluate(()=>window.attachmentQa.cancelled.every(x=>/^[a-f0-9-]{36}$/.test(x))))
   if(shots&&!android)await page.screenshot({path:path.join(shots,name+'-attachment-draft.png')})
   console.log('PASS',name,'three attachment sources, multiple file types, chunk boundary, release, cancel and denial')
   await page.close()
  }
 }finally{await browser.close();server.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
