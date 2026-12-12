const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath] = process.argv.slice(2)
const root = path.resolve(assets)
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2', '.ttf':'font/ttf' }
const server = http.createServer((req,res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const p = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!p.startsWith(root+path.sep) || !fs.statSync(p).isFile()) { res.writeHead(404).end(); return }
    res.writeHead(200, {'Content-Type': mime[path.extname(p)] || 'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  } catch { res.writeHead(404).end() }
})
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']})
  const out=process.argv[4]
  if(out)fs.mkdirSync(out,{recursive:true})
  try {
    for(const f of [{name:'iPhone',w:390,h:844,allowTools:true},{name:'Android',w:393,h:851,android:true,allowTools:true}]) {
      const page=await browser.newPage({viewport:{width:f.w,height:f.h},locale:'zh-CN',hasTouch:true})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(({android,allowTools})=>{
        window.seekDeckAndroid=!!android
        if(android)window.seekDeckAndroidSmallestWidth=393
        localStorage.setItem('chat-demo:locale','zh-CN')
        localStorage.setItem('chat-demo:auto-read-replies-v2','true')
        localStorage.setItem('chat-demo:auto-read-deepseek-consent-v1','yes')
        const target={connectionId:'fixture',modelId:'fixture',label:'测试模型'}
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:target,
          favorites:[target],directory:{fixture:[{id:'fixture',label:'测试模型'}]},manual:{},efforts:{},known:{},overrides:{}}))
        window.tts={requests:[], body:[], cancel:[], pending:null, played:0, stopped:0}
        class FakeAudioContext {
          state='running'
          get currentTime(){return performance.now()/1000}
          destination={}
          resume(){this.state='running';return Promise.resolve()}
          close(){this.state='closed';return Promise.resolve()}
          createBuffer(){return {duration:1,copyToChannel(){}}}
          createBufferSource(){
            const source={connect(){},disconnect(){},onended:null,start(){
              window.tts.played++
              const timer=setTimeout(()=>source.onended?.(),1500)
              source.stop=()=>{clearTimeout(timer);window.tts.stopped++}
            },stop(){}}
            return source
          }
        }
        window.AudioContext=FakeAudioContext
        const b64=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s)))
        const emit=(id,...frames)=>window.seekDeckReceive({type:'data',id,
          data:b64(frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join(''))})
        const end=id=>window.seekDeckReceive({type:'end',id})
        const header=(id,contentType)=>window.seekDeckReceive({type:'response',id,status:200,contentType})
        const start=(id)=>({type:'message_start',message:{id,model:'fixture'}})
        const text=(index,text)=>({type:'content_block_start',index,content_block:{type:'text',text}})
        const delta=(index,text)=>({type:'content_block_delta',index,delta:{type:'text_delta',text}})
        const stop=index=>[{type:'content_block_stop',index},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}]
        window.finishSpeechMock=(failure=false)=>{ const id=window.tts.pending; if(!id)return
          const terminal=failure
            ? [{type:'content_block_stop',index:1},{type:'message_delta',delta:{stop_reason:'refusal'}},{type:'message_stop'}]
            : [delta(1,' 收尾不带标点'),...stop(1)]
          emit(id,...terminal);end(id);window.tts.pending=null }
        let hidden=false
        Object.defineProperty(document,'visibilityState',{get:()=>hidden?'hidden':'visible'})
        window.setSpeechVisibility=value=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'))}
        window.rollOfficialEpoch=()=>window.seekDeckReceive({type:'status',status:{ready:true,registry:true,
          officialKeyReady:true,epoch:'new-credential',mode:'custom',format:'messages',model:'fixture'}})
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return{ready:true,registry:true,officialKeyReady:true,epoch:'qa',mode:'custom',format:'messages',model:'fixture'}
          if(req.op==='modelConnections')return{legacy:target,connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true},
            {id:'fixture',kind:'custom',label:'测试模型',base:'https://test.invalid/v1',format:'messages',hasKey:true},
            ...(allowTools?[{id:'magpie',kind:'magpie',base:'https://test.invalid/v1',label:'Magpie',format:'messages',hasKey:true}]:[])]}
          if(req.op==='location')return{status:'denied'}
          if(req.op==='cancel'){window.tts.cancel.push(req.id);return true}
          if(req.op!=='request')return true
          if(req.route==='/v1/tools/tts'){
            window.tts.requests.push(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
            setTimeout(()=>{
              header(req.id,'application/octet-stream')
              window.seekDeckReceive({type:'data',id:req.id,data:btoa(String.fromCharCode(...new Uint8Array(512)))})
              end(req.id)
            },30)
            return true
          }
          if(!req.route.endsWith('/messages'))return true
          if(req.purpose==='turnTitle'){
            setTimeout(()=>{header(req.id,'text/event-stream');emit(req.id,start(req.id),text(0,'语音测试'),...stop(0));end(req.id)},10)
            return true
          }
          window.tts.body.push(req.id)
          setTimeout(()=>{
            header(req.id,'text/event-stream')

            window.tts.pending=req.id
            emit(req.id,start(req.id),
              {type:'content_block_start',index:0,content_block:{type:'thinking',thinking:'保密思考。'}},
              {type:'content_block_stop',index:0},text(1,'正在朗读第一句。\n\n```js\nconst secret=42\n```\n\n![图片说明](https://test.invalid/image.png)\n\n'))
          },25)
          return true
        }}}}
      },f)
      await page.goto(origin)
      await page.waitForFunction(()=>window.seekDeckUIReady===true)
      const editor=page.locator('textarea:visible').first()
      const submit=async value=>{await editor.fill(value);await editor.press('Enter')}
      const startPending=async value=>{
        await submit(value)
        await page.waitForFunction(()=>!!window.tts.pending)
        await page.getByText('正在朗读第一句。',{exact:true}).last().waitFor()
      }
      const finish=async (failure=false)=>{
        await page.evaluate(failure=>window.finishSpeechMock(failure),failure)
        await page.waitForFunction(()=>!window.tts.pending)
        await page.getByRole('button',{name:'停止生成',exact:true}).waitFor({state:'detached'})
      }
      await startPending('工具请求期间不得提前朗读')
      const speaker=page.locator('#chat-auto-read')
      assert.equal(await speaker.getAttribute('data-auto-read-state'),'on')
      assert.deepEqual(await page.evaluate(()=>window.tts.requests),[])
      await finish(true)
      assert.deepEqual(await page.evaluate(()=>window.tts.requests),[],'refused prose is not sent')

      await startPending('离开后返回当前聊天')
      await page.getByRole('button',{name:'开启新对话',exact:true}).first().click()
      await page.getByRole('button',{name:'打开边栏',exact:true}).click()
      await page.getByText('语音测试',{exact:true}).last().click()
      await page.getByText('正在朗读第一句。',{exact:true}).last().waitFor()
      await finish()
      assert.deepEqual(await page.evaluate(()=>window.tts.requests),[],'A → B → A invalidates pending speech')

      await startPending('切到后台再切回')
      await page.evaluate(()=>{window.setSpeechVisibility(true);window.setSpeechVisibility(false)})
      await finish()
      assert.deepEqual(await page.evaluate(()=>window.tts.requests),[],'background cancels pending speech')

      await startPending('更换官方认证后')
      await page.evaluate(()=>window.rollOfficialEpoch())
      await finish()
      assert.deepEqual(await page.evaluate(()=>window.tts.requests),[],'credential epoch change invalidates deferred narration')
      assert.deepEqual(errors,[])
      console.log('PASS',f.name,'tool-enabled deferral, refusal, navigation revert, background, credential epoch')
      await page.close()
    }
  } finally {await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
