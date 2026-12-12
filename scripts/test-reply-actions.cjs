const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs'), http=require('node:http'), path=require('node:path'), crypto=require('node:crypto')
const [assets, executablePath, output]=process.argv.slice(2)
const root=path.resolve(assets)
const media={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'}
const objects=new Map()
const digest=(data)=>crypto.createHash('sha256').update(data).digest('hex')
const server=http.createServer(async(req,res)=>{
  try{
    const route=new URL(req.url,'http://localhost').pathname
    if(route==='/dav-fixture'){
      let data=''
      for await(const chunk of req)data+=chunk
      const m=JSON.parse(data)
      let result
      switch(m.op){
        case 'chatSyncJournalTag':result=digest(Buffer.from(m.body,'base64'));break
        case 'chatSyncObjectName':result='obj-'+digest(Buffer.from(m.body,'base64'));break
        case 'chatSyncJournalList':result=[...objects.keys()].filter(name=>name.startsWith('evt-'));break
        case 'chatSyncGet':result=objects.has(m.name)?{code:200,body:objects.get(m.name)}:{code:404};break
        case 'chatSyncPut':
          if(objects.has(m.name))assert.equal(objects.get(m.name),m.body)
          else objects.set(m.name,m.body)
          result={code:201};break
        default:throw Error(m.op)
      }
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result))
    }
    const file=path.resolve(root,'.'+(route==='/'?'/index.html':route))
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return res.writeHead(404).end()
    return res.writeHead(200,{'Content-Type':media[path.extname(file)]||'application/octet-stream'}).end(fs.readFileSync(file))
  }catch(e){console.error(e);res.writeHead(500).end()}
})
const phoneUA='Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const tabletUA='Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf3sAAAAASUVORK5CYII='
const fence=String.fromCharCode(96).repeat(3)
const HTML='<div>DO_NOT_COPY_HTML</div>'
const SVG='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><title>DO_NOT_READ_SVG</title><circle r="2" cx="4" cy="4"/></svg>'
const code=(type,body)=>[fence+type,body,fence,''].join('\n')
const prose='这是应该复制和朗读的正文。'
const mixed=[prose,'[shuheng:generated-images]',code('svg',SVG),code('html',HTML),'![DO_NOT_READ_IMAGE](data:image/png;base64,ZXhhbXBsZQ==)'].join('\n\n')
const timestamp=Date.now()-1000
const reply=(id,parentId,blocks,extra={})=>({id,parentId,role:'assistant',createdAt:timestamp+3,prefix:false,status:'done',model:'deepseek-flash',blocks,...extra})
const user=(id,parentId,selectedChildId,content)=>({id,parentId,selectedChildId,createdAt:timestamp,role:'user',content,files:[]})
const imgJob={state:'complete',request:{model:'stable-image',prompt:'Test image',n:1},images:[{dataUrl:image,width:1,height:1}]}
const session={id:'footer-fixture',title:'回复操作校验',createdAt:timestamp,updatedAt:timestamp+3,rootMessageId:'q1',modelBinding:{connectionId:'deepseek',modelId:'deepseek-flash'},messages:[
  user('q1',null,'mixed','生成图片、SVG 和 HTML'),
  reply('mixed','q1',[{type:'thinking',thinking:'DO_NOT_READ_PRIVATE'},{type:'text',text:mixed}],{
    selectedChildId:'q2',imageJob:imgJob,performance:{firstTokenMs:250,decodeTokensPerSecond:23},
    billing:[{mode:'official',model:'deepseek-flash',usage:{
      input_tokens:100,cache_read_input_tokens:10,cache_creation_input_tokens:10,output_tokens:200,
    },tariff:{checked:'2026-12-12',offPeak:{cacheHit:2,cacheMiss:100,output:400},
      peak:{cacheHit:4,cacheMiss:200,output:800},possiblePeak:false}}],
  }),
  user('q2','mixed','image-only','只要图片'),
  reply('image-only','q2',[],{imageJob:imgJob,selectedChildId:'q3'}),
  user('q3','image-only','ordinary','只要文字'),
  reply('ordinary','q3',[{type:'text',text:'普通历史回复。'}]),
]}
const expected=['复制文本','朗读正文','本轮 API 用量与费用','回复性能']
const settle=async(fn)=>{
  for(let i=0;i<120;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}
  throw Error('sync condition did not settle')
}
;(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  async function newDevice(name,width,height,userAgent){
    const page=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true,locale:'zh-CN',userAgent})
    page.setDefaultTimeout(7000)
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
    await page.addInitScript(()=>{
      localStorage.setItem('chat-demo:locale','zh-CN')
      window.lastClipboard=''
      window.ttsBodies=[]
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.lastClipboard=text}}})
      window.AudioContext=class {
        constructor(){this.sampleRate=24000;this.state='running';this.currentTime=0;this.destination={}}
        resume(){this.state='running';return Promise.resolve()}
        close(){this.state='closed';return Promise.resolve()}
      }
      window.webkit={messageHandlers:{seekDeck:{postMessage:async m=>{
        if(m.op.startsWith('chatSync')){
          const r=await fetch('/dav-fixture',{method:'POST',body:JSON.stringify(m)})
          if(!r.ok)throw new Error('fixture request failed')
          return await r.json()
        }
        if(m.op==='status')return{ready:true,registry:true,officialKeyReady:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'test'}
        if(m.op==='modelConnections')return{legacy:{connectionId:'deepseek',modelId:'deepseek-flash'},connections:[{
          id:'deepseek',label:'DeepSeek',kind:'official',base:'https://api.deepseek.com',format:'messages',hasKey:true
        }]}
        if(m.op==='location')return{status:'denied'}
        if(m.op==='request'&&m.route==='/v1/tools/tts'){
          const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m.body),c=>c.charCodeAt(0))))
          window.ttsBodies.push(body)
          setTimeout(()=>window.seekDeckReceive({id:m.id,type:'response',status:200,contentType:'audio/pcm'}),0)
          return true
        }
        return true
      }}}}
    })
    page.errors=[]
    page.on('pageerror',err=>page.errors.push(err.message))
    await page.goto(origin)
    await page.waitForFunction(()=>window.seekDeckUIReady===true)
    return page
  }
  const enable=(page,open)=>page.evaluate(open=>{
    localStorage.setItem('deck-chat-sync-v1',JSON.stringify({enabled:true,journal:true,scope:'fixture',show:false,interval:5}))
    if(open)localStorage.setItem('chat-demo:last-open-session','footer-fixture')
  },open)
  const inspect=async(page,name,verifyPerformance=true)=>{
    const mixed=page.locator('[data-conversation-message="mixed"]')
    const toolbar=mixed.locator('[data-reply-actions]')
    await toolbar.waitFor()
    await mixed.locator('[data-final-images]').waitFor()
    await mixed.locator('[data-kind="html"][data-testid="code-artifact"]').waitFor()
    await mixed.locator('[data-kind="svg"][data-testid="code-artifact"]').waitFor()
    assert.deepEqual(await toolbar.getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),expected)
    await toolbar.getByRole('button',{name:expected[0],exact:true}).click()
    await page.waitForFunction(()=>window.lastClipboard!==''); assert.equal(await page.evaluate(()=>window.lastClipboard),prose)
    await toolbar.getByRole('button',{name:expected[1],exact:true}).click()
    await page.waitForFunction(()=>window.ttsBodies.length===1)
    assert.equal(await page.evaluate(()=>window.ttsBodies[0].text),prose)
    await toolbar.getByRole('button',{name:'停止朗读',exact:true}).click()
    await toolbar.getByRole('button',{name:expected[2],exact:true}).click()
    const bill=page.getByRole('dialog',{name:expected[2]})
    await bill.getByText('已记录的模型 Token: 320',{exact:true}).waitFor()
    await bill.getByRole('button',{name:'关闭',exact:true}).click()
    await toolbar.getByRole('button',{name:expected[3],exact:true}).click()
    const perf=page.getByRole('dialog',{name:expected[3]})
    if (verifyPerformance) await perf.getByText('250 毫秒',{exact:true}).waitFor()
    else await perf.getByText(/无法还原首字时延/).waitFor()
    await perf.getByRole('button',{name:'关闭',exact:true}).click()
    const silent=page.locator('[data-conversation-message="image-only"] [data-reply-actions]')
    assert.deepEqual(await silent.getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),expected)
    assert(await silent.getByRole('button',{name:expected[0]}).isDisabled())
    assert(await silent.getByRole('button',{name:expected[1]}).isDisabled())
    await silent.getByRole('button',{name:expected[2]}).click()
    await bill.getByText('这条历史回复没有可核实的计费记录，无法还原费用。').waitFor()
    await bill.getByRole('button',{name:'关闭',exact:true}).click()
    await silent.getByRole('button',{name:expected[3]}).click()
    await page.getByText(/无法还原首字时延/).waitFor()
    await perf.getByRole('button',{name:'关闭',exact:true}).click()
    assert.equal(await page.locator('[data-conversation-message="ordinary"] [data-reply-actions] button').count(),4)
    if(output){
      fs.mkdirSync(output,{recursive:true})
      await toolbar.evaluate(n=>n.scrollIntoView({block:'center'}))
      await page.screenshot({path:path.join(output,name+'-reply-actions.png')})
    }
    assert.deepEqual(page.errors,[])
  }
  try{
    const first=await newDevice('phone',390,844,phoneUA)
    await first.evaluate(async session=>{
      const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('chat-demo');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
      const tx=db.transaction(['sessions','sessionSummaries','syncMarks'],'readwrite')
      const {id,title,createdAt,updatedAt}=session
      tx.objectStore('sessions').put(session)
      tx.objectStore('sessionSummaries').put({id,title,createdAt,updatedAt,fileIds:[]})
      tx.objectStore('syncMarks').put({id,stamp:crypto.randomUUID(),deleted:false})
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})
      db.close()
    },session)
    await enable(first,true)
    await first.reload()
    await settle(()=>[...objects.keys()].some(name=>name.startsWith('evt-')))
    await inspect(first,'iPhone')
    const second=await newDevice('tablet',1024,768,tabletUA)
    await enable(second,false)
    await second.reload()
    await second.locator('[data-session-id="footer-fixture"]').click()
    await inspect(second,'iPad')
    console.log('PASS: local and WebDAV-restored generated image / HTML / SVG reply actions, ordered controls, plain copy/manual speech, and historical telemetry')
  }finally{await browser.close();server.close()}
})().catch(err=>{console.error(err);server.close();process.exitCode=1})
