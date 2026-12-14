const {waitForChatDatabase}=require('./mock-chat-db.cjs')
const {chromium,webkit}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')
const [dist,chrome,shots]=process.argv.slice(2)
const root=path.resolve(dist)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml'}
const server=http.createServer((req,res)=>{
  try{
    const u=new URL(req.url,'http://localhost'),f=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname))
    if(!f.startsWith(root+path.sep)||!fs.statSync(f).isFile())return res.writeHead(404).end()
    res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream')
    fs.createReadStream(f).pipe(res)
  }catch{return res.writeHead(404).end()}
})
const settings=async()=>{
  const db=await new Promise((yes,no)=>{const r=indexedDB.open('chat-demo');r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error)})
  const transaction=db.transaction(['sessions','sessionSummaries'],'readwrite')
  for(const [id,contents] of [['original','第一个版本'],['changed','第二个版本'],['local-only','本地三维']]){
    const now=Date.now()
    const source=id==='local-only'?'<script>import("https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js")</script>':
      '<script src="https://cdn.jsdelivr.net/demo-fixture.js"></script><script src="https://forbidden.invalid/probe.js"></script><p>'+contents+'</p>'
    const session={id,title:id,createdAt:now,updatedAt:now}
    transaction.objectStore('sessionSummaries').put({...session,fileIds:[]})
    transaction.objectStore('sessions').put({...session,rootMessageId:id+'-q',messages:[
      {id:id+'-q',role:'user',content:'预览示例',parentId:null,selectedChildId:id+'-a',createdAt:now,files:[]},
      {id:id+'-a',role:'assistant',status:'done',model:'deepseek-flash',prefix:false,parentId:id+'-q',createdAt:now,
       blocks:[{type:'text',text:String.fromCharCode(96).repeat(3)+'html\n'+source+'\n'+String.fromCharCode(96).repeat(3)}]}
    ]})
  }
  await new Promise((yes,no)=>{transaction.oncomplete=yes;transaction.onerror=()=>no(transaction.error)})
  db.close()
}
;(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const base='http://127.0.0.1:'+server.address().port
 const browser=process.env.PREVIEW_NETWORK_WEBKIT==='1'?await webkit.launch({headless:true}):
  await chromium.launch({executablePath:chrome,headless:true})
 try{
  const visuals=[]
  for(const p of [{id:'iPhone',width:390,height:844,dark:true},{id:'iPad',width:1024,height:768},{id:'Android',width:360,height:800,dark:true}]){
   const page=await browser.newPage({viewport:{width:p.width,height:p.height},isMobile:p.id!=='iPad',hasTouch:true,
    userAgent:'Mozilla/5.0 ('+p.id+') AppleWebKit/605.1.15',colorScheme:p.dark?'dark':'light',locale:'zh-CN'})
   page.setDefaultTimeout(8000)
   const seen=[]
   await page.route('**/*',route=>{
    const url=route.request().url()
    if(url.startsWith(base+'/'))return route.continue()
    seen.push(url)
    if(url==='https://cdn.jsdelivr.net/demo-fixture.js')
      return route.fulfill({status:200,contentType:'text/javascript',body:'document.documentElement.dataset.fixtureLoaded="yes"'})
    return route.abort()
   })
   await page.addInitScript(({id,dark})=>{
    if(id==='Android'){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=360}
    localStorage.setItem('chat-demo:locale','zh-CN')
    localStorage.setItem('chat-demo:code-auto-open-html','false')
    window.previewCommands=[]
    window.webkit={messageHandlers:{seekDeck:{postMessage:async q=>{
      if(q.op==='status')return{ready:true,officialKeyReady:true,mode:'official',format:'messages',model:'deepseek-flash',epoch:'test'}
      if(q.op.startsWith('codePreview')){
        window.previewCommands.push(q)
        return true
      }
      return{status:'denied'}
    }}}}
   },p)
   await page.goto(base)
   await waitForChatDatabase(page)
   await page.evaluate(settings)
   await page.reload()
   const open=async id=>{
     await page.locator('[data-glass-tab=history]').click()
     await page.locator('[data-session-id='+id+']').click()
     await page.locator('[data-kind=html]').getByRole('button',{name:'预览',exact:true}).click()
   }
   const consent=page.getByTestId('preview-network-consent')
   await open('original')
   await consent.waitFor()
   assert.equal(await consent.locator('li').allTextContents().then(x=>x.join(',')),'cdn.jsdelivr.net')
   assert.deepEqual(seen,[])
   assert.equal(await page.evaluate(()=>window.previewCommands.some(x=>x.op==='codePreviewShow')),false)
   const appearance=await consent.evaluate(el=>{
     const css=getComputedStyle(el)
     return{background:css.backgroundColor,blur:css.backdropFilter||css.webkitBackdropFilter}
   })
   assert.match(appearance.blur,/blur/)
   visuals.push(appearance.background)
   if(shots){
     fs.mkdirSync(shots,{recursive:true})
     await page.screenshot({path:path.join(shots,p.id+'-network-consent.png')})
   }
   await consent.getByRole('button',{name:'允许并记住'}).click()
   await page.waitForFunction(()=>window.previewCommands.some(x=>x.op==='codePreviewShow'&&x.networkHosts?.[0]==='cdn.jsdelivr.net'))
   const granted=await page.evaluate(()=>window.previewCommands.filter(x=>x.op==='codePreviewShow').at(-1))
   assert.deepEqual(granted.networkHosts,['cdn.jsdelivr.net'])
   assert.deepEqual(seen,[],'trusted app must not itself load any HTML resource')
   await page.reload()
   await open('original')
   await page.waitForFunction(()=>window.previewCommands.some(x=>x.op==='codePreviewShow'&&x.networkHosts?.[0]==='cdn.jsdelivr.net'))
   assert.equal(await consent.count(),0,'same exact HTML must not ask again after a restart')
   await page.locator('[data-preview-network=allowed]').click()
   await page.waitForFunction(()=>{
     const q=window.previewCommands.filter(x=>x.op==='codePreviewShow').at(-1)
     return q&&!q.networkHosts
   })
   await page.reload()
   await open('original')
   await consent.waitFor()
   await consent.getByRole('button',{name:'允许并记住'}).click()
   await page.reload()
   await open('changed')
   await consent.waitFor()
   await consent.getByRole('button',{name:'离线预览'}).click()
   await page.waitForFunction(()=>window.previewCommands.some(x=>x.op==='codePreviewShow'&&!x.networkHosts))
   await page.reload()
   await open('local-only')
   await page.waitForFunction(()=>window.previewCommands.some(x=>x.op==='codePreviewShow'&&!x.networkHosts))
   assert.equal(await consent.count(),0,'already bundled resources must not require network')
   await page.close()
   console.log('PASS',p.id,'Liquid Glass consent, scope, offline choice, remembers across reload, revoke, changed HTML, bundled exception')
  }
  assert.notEqual(visuals[0],visuals[1],'dark and light cards have different computed backgrounds')
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1})
