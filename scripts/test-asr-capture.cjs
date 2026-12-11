const assert = require('node:assert/strict')
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const [dist, executablePath] = process.argv.slice(2)
const assets = path.resolve(dist)
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'}
const server=http.createServer((req,res)=>{
  const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'))
  if(!file.startsWith(assets+path.sep)||!fs.existsSync(file))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream'})
  fs.createReadStream(file).pipe(res)
})
;(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await chromium.launch({executablePath,headless:true,args:[
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'
 ]})
 try {
   const page=await browser.newPage({viewport:{width:393,height:873},isMobile:true,hasTouch:true,locale:'zh-CN'})
   page.setDefaultTimeout(15000)
   await page.route('**/*', r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
   await page.addInitScript(()=>{
     window.seekDeckAndroid=true
     localStorage.setItem('chat-demo:locale','zh-CN')
     const rawGet=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
     const rawContext=window.AudioContext
     const tests=window.voiceQA={requests:[],tracks:[],contexts:[],fail:false,stalled:false,pending:false}
     const rawTimeout=window.setTimeout
     window.setTimeout=(fn,time,...args)=>rawTimeout(fn,(tests.stalled || tests.muted) && time===5000?100:time,...args)
     navigator.mediaDevices.getUserMedia=async (...args)=>{
       if(tests.fail)throw new DOMException('Fixture audio device start failure','NotReadableError')
       if(tests.pending)await new Promise(resolve=>{tests.finishPermission=resolve})
       const stream=await rawGet(...args)
       for(const track of stream.getAudioTracks())Object.defineProperty(track,'muted',{get:()=>tests.muted===true})
       tests.tracks.push(...stream.getAudioTracks())
       return stream
     }
     window.AudioContext=class extends rawContext {
       constructor(...options){super(...options);tests.contexts.push({explicit:options[0]?.sampleRate??null,rate:this.sampleRate})}
       createScriptProcessor(...args){
         const node=super.createScriptProcessor(...args)
         if(tests.stalled)node.connect=()=>node
         return node
       }
     }
     const route={connectionId:'deepseek',modelId:'deepseek-flash'}
     const status={ready:true,officialKeyReady:true,registry:true,mode:'official',format:'completions',model:route.modelId,epoch:'fixture'}
     window.webkit={messageHandlers:{seekDeck:{postMessage:async q=>{
       if(q.op==='status')return status
       if(q.op==='modelConnections')return {legacy:route,connections:[{
         id:'deepseek',kind:'official',format:'messages',label:'DeepSeek API',hasKey:true,base:'https://api.deepseek.com'
       }]}
       if(q.op==='request'){
         if(q.route!=='/v1/tools/asr')throw new Error('Only mock speech is permitted')
         const buffer=Uint8Array.from(atob(q.body),c=>c.charCodeAt(0))
         const form=await new Response(buffer,{headers:{'Content-Type':q.contentType}}).formData()
         const audio=form.get('file')
         const blob=await audio.arrayBuffer()
         const v=new DataView(blob)
         const ascii=(pos,n)=>String.fromCharCode(...new Uint8Array(blob,pos,n))
         let peak=0; for(let i=44;i+1<blob.byteLength;i+=2)peak=Math.max(peak,Math.abs(v.getInt16(i,true)))
         tests.requests.push({method:q.method,route:q.route,type:audio.type,name:audio.name,
           riff:ascii(0,4),wave:ascii(8,4),pcm:v.getUint16(20,true),channels:v.getUint16(22,true),
           rate:v.getUint32(24,true),bits:v.getUint16(34,true),dataTag:ascii(36,4),
           size:blob.byteLength,dataSize:v.getUint32(40,true),peak})
         window.seekDeckReceive({id:q.id,type:'response',status:200,contentType:'application/json'})
         const reply=JSON.stringify({text:'Fixture transcript'})
         window.seekDeckReceive({id:q.id,type:'data',data:btoa(reply)})
         window.seekDeckReceive({id:q.id,type:'end'})
         return true
       }
       return {status:'denied'}
     }}}}
   })
   await page.goto(origin)
   const start=page.getByRole('button',{name:'语音输入',exact:true})
   const stop=page.getByRole('button',{name:'结束录音并转写',exact:true})
   await start.click()
   await stop.waitFor()
   await page.waitForFunction(()=>window.voiceQA.tracks.some(track=>track.readyState==='live'))
   await page.waitForTimeout(1250)
   assert.ok(await stop.isVisible(),'capture remains active after the first click')
   await stop.click()
   await page.waitForFunction(()=>document.querySelector('textarea')?.value==='Fixture transcript')
   const result=await page.evaluate(()=>({requests:window.voiceQA.requests,contexts:window.voiceQA.contexts,
     trackStates:window.voiceQA.tracks.map(x=>x.readyState)}))
   assert.ok(result.contexts.every(c=>c.explicit===null&&c.rate>0),'AudioContext is not forced to 16 kHz')
   assert.equal(result.requests.length,1)
   const {size,dataSize,peak,...header}=result.requests[0]
   assert.deepEqual(header,{method:'POST',route:'/v1/tools/asr',type:'audio/wav',name:'recording.wav',
     riff:'RIFF',wave:'WAVE',pcm:1,channels:1,rate:16000,bits:16,dataTag:'data'})
   assert.ok(dataSize>=16000&&dataSize===size-44,'one-second PCM buffered; WAV sizes match')
   assert.ok(peak>0,'known input should not encode to silent PCM')
   assert.deepEqual(result.trackStates,['ended'])
   await page.evaluate(()=>{window.voiceQA.pending=true})
   await start.click()
   await page.getByRole('button',{name:'正在启动麦克风，点击取消',exact:true}).click()
   await page.evaluate(()=>{window.voiceQA.finishPermission();window.voiceQA.pending=false})
   await page.waitForFunction(()=>window.voiceQA.tracks.length===2 && window.voiceQA.tracks[1].readyState==='ended')
   assert.equal(await page.evaluate(()=>window.voiceQA.requests.length),1)
   await page.evaluate(()=>{window.voiceQA.stalled=true})
   await start.click()
   await start.waitFor()
   await page.getByText(/无法启动麦克风/).waitFor()
   await page.waitForFunction(()=>window.voiceQA.tracks.length===3 && window.voiceQA.tracks[2].readyState==='ended')
   await page.evaluate(()=>{window.voiceQA.stalled=false;window.voiceQA.muted=true})
   await start.click()
   await page.waitForFunction(()=>window.voiceQA.tracks.length===4 && window.voiceQA.tracks[3].readyState==='ended')
   assert.equal(await stop.isVisible(),false,'muted track never became active')
   await page.evaluate(()=>{window.voiceQA.muted=false;window.voiceQA.fail=true})
   await start.click()
   await page.getByText(/无法启动麦克风/).waitFor()
   assert.equal(await page.evaluate(()=>window.voiceQA.requests.length),1)
   console.log('PASS Android-style app UI with fake Chromium microphone: recording remains active, one DeepSeek WAV request, transcript insertion, device-start error')
 } finally {
   await browser.close()
   server.close()
 }
})().catch(err=>{console.error(err);process.exitCode=1;server.close()})
