const { waitForChatDatabase } = require('./mock-chat-db.cjs')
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
  const out=process.argv[4]
  const browser=await chromium.launch({executablePath,headless:true})
  try{
    for(const t of [
      {id:'iPhone',w:390,h:844,status:'stopped',error:'interrupted',ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'},
      {id:'iPad',w:834,h:1194,status:'error',error:'network',ua:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15'}
    ]){
      const page=await browser.newPage({viewport:{width:t.w,height:t.h},locale:'zh-CN',isMobile:true,hasTouch:true,userAgent:t.ua})
      page.setDefaultTimeout(10000)
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(()=>{
        Object.defineProperty(navigator,'maxTouchPoints',{value:5})
        localStorage.setItem('chat-demo:locale','zh-CN')
        const model='deepseek-flash'
        window.posts=[]
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return{ready:true,registry:true,officialKeyReady:true,mode:'official',format:'messages',model,epoch:'retry-fixture'}
          if(req.op==='modelConnections')return{legacy:{connectionId:'deepseek',modelId:model},connections:[{id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:true}]}
          if(req.op==='location')return{status:'denied'}
          if(req.op==='request'){
            const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(req.body),c=>c.charCodeAt(0))))
            window.posts.push(body)
            const id=req.id
            const frames=[{type:'message_start',message:{id,model}},
              {type:'content_block_start',index:0,content_block:{type:'text',text:'这次完整回复。'}},
              {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn'}},{type:'message_stop'}]
            const encoded=btoa(String.fromCharCode(...new TextEncoder().encode(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join(''))))
            setTimeout(()=>{
              window.seekDeckReceive({id,type:'response',status:200,contentType:'text/event-stream'})
              window.seekDeckReceive({id,type:'data',data:encoded})
              window.seekDeckReceive({id,type:'end'})
            },20)
            return true
          }
          return true
        }}}}
      })
      await page.goto(origin)
      await waitForChatDatabase(page)
      await page.evaluate(async({status,error})=>{
        const db=await new Promise((resolve,reject)=>{
          const r=indexedDB.open('chat-demo');r.onupgradeneeded=()=>r.transaction.abort();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
        })
        const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
        const now=Date.now()
        const row={id:'retry-demo',title:'安排周末阅读',createdAt:now,updatedAt:now,modelBinding:{connectionId:'deepseek',modelId:'deepseek-flash'}}
        tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
        tx.objectStore('sessions').put({...row,rootMessageId:'q',messages:[
          {id:'q',role:'user',content:'帮我安排周末阅读。',parentId:null,selectedChildId:'a',createdAt:now,files:[]},
          {id:'a',role:'assistant',parentId:'q',createdAt:now,status,model:'deepseek-flash',prefix:true,
            error:{kind:error,message:'',localMessage:{key:'backgroundResumeUnknown'}},
            blocks:[{type:'text',text:'这是中断前收到的片段。'}]},
        ]})
        for(const sample of [
          {id:'off-demo',name:'非思考完成示例',effort:'off',thinking:false},
          {id:'thinking-demo',name:'深度思考完成示例',effort:'high',thinking:true},
          {id:'standard-reasoning-demo',name:'普通思考完成示例',effort:'low',thinking:false},
          {id:'unexpected-thinking-demo',name:'服务端仍思考示例',effort:'off',thinking:false,returnedThinking:true},
        ]){
          const demo={...row,id:sample.id,title:sample.name}
          tx.objectStore('sessionSummaries').put({...demo,fileIds:[]})
          tx.objectStore('sessions').put({...demo,rootMessageId:'q',messages:[
            {id:'q',role:'user',content:sample.name,parentId:null,selectedChildId:'a',createdAt:now,files:[]},
            {id:'a',role:'assistant',parentId:'q',createdAt:now,status:'done',model:'deepseek-flash',prefix:true,
              effort:sample.effort,thinking:sample.thinking,
              blocks:[...(sample.returnedThinking?[{type:'thinking',thinking:'供应商仍返回了思考。'}]:[]),
                {type:'text',text:'这是已完成的回答。'}]},
          ]})
        }
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject});db.close()
      },t)
      await page.reload()
      if(t.id==='iPhone')await page.getByRole('button',{name:'打开边栏',exact:true}).click()
      await page.locator('[data-session-id="retry-demo"]').click()
      await page.getByText('这是中断前收到的片段。',{exact:true}).waitFor()
      const retry=page.getByRole('button',{name:'重试',exact:true})
      await retry.waitFor()
      assert.equal(await page.getByRole('button',{name:'继续生成',exact:true}).count(),0)
      assert.equal(await retry.count(),1)
      if(out){await retry.hover();await page.waitForTimeout(360);await page.screenshot({path:path.join(out,t.id+'-Retry-Only.png')})}
      await retry.click()
      await page.getByText('这次完整回复。',{exact:true}).waitFor()
      const posts=await page.evaluate(()=>window.posts)
      assert.equal(posts.length,1)
      const serialized=JSON.stringify(posts[0].messages)
      assert(serialized.includes('帮我安排周末阅读。')&&!serialized.includes('这是中断前收到的片段。'))
      for(const sample of ['thinking-demo','standard-reasoning-demo','unexpected-thinking-demo','off-demo']){
        if(t.id==='iPhone')await page.getByRole('button',{name:'打开边栏',exact:true}).click()
        await page.locator('[data-session-id="'+sample+'"]').click()
        await page.getByText('这是已完成的回答。',{exact:true}).waitFor()
        const regen=page.getByRole('button',{name:'重新生成',exact:true})
        assert.equal(await regen.count(),sample==='off-demo'?1:0)
        if(sample==='off-demo'){
          if(out){await regen.hover();await page.waitForTimeout(360);await page.screenshot({path:path.join(out,t.id+'-Off-Regenerate.png')})}
          await regen.click()
          await page.getByText('这次完整回复。',{exact:true}).waitFor()
          const payload=await page.evaluate(()=>window.posts.at(-1))
          assert.equal(payload.thinking.type,'disabled')
          assert.equal(await page.evaluate(()=>window.posts.length),2)
        }
      }
      console.log('PASS',t.id,': failure retry without prefill; completed regeneration only for off/non-thinking, no unexpected reasoning')
      await page.close()
    }
  }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
