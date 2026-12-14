const { chromium }=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const crypto=require('node:crypto')
const [assets,chrome,out]=process.argv.slice(2)
const root=path.resolve(assets)
const media={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'}
const files=new Map(), journals=new Map(), connections=new Map()
const journalTag=(type,b)=>crypto.createHmac('sha256','fixture-v2-key').update(type).update(b).digest('hex')
const attempts=new Map(), offlineDevices=new Set(), offlineHits=new Map()
let inFlight=0,peak=0,forced412=0,failCommit=false,lostAck=false,lag=5,puts=0
const recoveryFixture='夏日灯塔和湛蓝海岸的备忘录'
let salt=crypto.randomBytes(16)
const derive=(pass,salt)=>crypto.pbkdf2Sync(pass.normalize('NFC'),salt,600000,32,'sha256')
const header=()=>Buffer.concat([Buffer.from('SHC-PWD1'),salt])
let key=derive(recoveryFixture,salt)
const aad=name=>Buffer.concat([Buffer.from('ShuHengChat-Sync-v1:'+name),name==='state.json'?header():Buffer.alloc(0)])
const seal=(name,b)=>{
 const nonce=crypto.randomBytes(12), c=crypto.createCipheriv('aes-256-gcm',key,nonce)
 c.setAAD(aad(name))
 return Buffer.concat([name==='state.json'?header():Buffer.alloc(0),nonce,c.update(b),c.final(),c.getAuthTag()])
}
const open=(name,b,material=key)=>{
 if(name==='state.json')b=b.subarray(header().length)
 const c=crypto.createDecipheriv('aes-256-gcm',material,b.subarray(0,12))
 c.setAAD(aad(name));c.setAuthTag(b.subarray(-16))
 return Buffer.concat([c.update(b.subarray(12,-16)),c.final()])
}
const server=http.createServer(async (req,res)=>{
 try{
 const u=new URL(req.url,'http://localhost')
 if(u.pathname==='/fixture'){
  let body='';for await(const part of req)body+=part
  const {device,...r}=JSON.parse(body)
  const count=(attempts.get(device)||0)+1
  attempts.set(device,count)
  peak=Math.max(peak,count)
  inFlight++
  try{
   await new Promise(resolve=>setTimeout(resolve,lag))
   const {op,name,etag}=r
   if(device.startsWith('v2-')){
    const provider=device.split('-')[1]
    const store=journals.get(provider)??{files:new Map(),created:false,writes:0}
    journals.set(provider,store)
    let result
    switch(op){
     case 'chatSyncConfig':result=connections.get(device)??{};break
     case 'chatSyncReveal':
      assert.equal(r.scope,provider);result=r.field==='password'?'synthetic-dav-password':recoveryFixture;break
     case 'chatSyncConnect':
      assert(!('mode' in r));assert(!('confirmation' in r))
      if(r.replacingScope){
       assert.equal(r.password,'');assert.equal(r.recovery,'')
       assert.equal(r.replacingScope,provider);assert.equal(r.user,connections.get(device).user)
       if(r.directory==='occupied')result={error:'dav-journal-nonempty'}
       else {
        result={scope:provider,journal:true,remote:true}
        connections.set(device,{...connections.get(device),base:r.base,directory:r.directory})
       }
      }
      else if(r.directory==='occupied')result={error:'dav-journal-nonempty'}
      else if(!store.created&&[...r.recovery].length<12)result={error:'dav-recovery-length'}
      else if(r.recovery!==recoveryFixture)result={error:'dav-recovery-key'}
      else {
       const remote=store.created;store.created=true;result={scope:provider,journal:true,remote}
       connections.set(device,{...result,base:r.base,directory:r.directory,user:r.user,hasPassword:Boolean(r.password),hasRecovery:true})
      }
      break
     case 'chatSyncJournalTag':result=journalTag('evt',Buffer.from(r.body,'base64'));break
     case 'chatSyncJournalList':result=[...store.files.keys()].filter(k=>k.startsWith('evt-'));break
     case 'chatSyncObjectName':result='obj-'+journalTag('obj',Buffer.from(r.body,'base64'));break
     case 'chatSyncGet':
      assert.notEqual(name,'state.json');assert.equal(etag,undefined)
      if(!store.files.has(name))result={code:404}
      else try{result={code:200,body:open(name,store.files.get(name)).toString('base64')}}
      catch(error){if(!name.startsWith('evt-'))throw error;result={code:200,eventCorrupt:true}}
      break
     case 'chatSyncPut':{
      assert.notEqual(name,'state.json');assert.equal(etag,undefined)
      const bytes=Buffer.from(r.body,'base64')
      if(store.files.has(name)){
       assert.deepEqual(open(name,store.files.get(name)),bytes,'never overwrite unrelated content')
      } else {
       store.files.set(name,seal(name,bytes));if(name.startsWith('evt-'))store.writes++
      }
      result={code:201};break
     }
     default:throw Error('Unexpected journal request '+op)
    }
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));return
   }
   if(op==='chatSyncGet'&&offlineDevices.has(device)){
    offlineHits.set(device,(offlineHits.get(device)||0)+1)
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:'dav-offline'}));return
   }
   let value
   if(op==='chatSyncConfig')value={}
   else if(op==='chatSyncConnect'){
    const state=files.get('state.json'),pass=r.recovery?.normalize('NFC')??''
    if(device==='password-creator'&&r.directory!=='备份/聊天')throw new Error('Separate directory missing')
    if(device==='offline-draft')value={error:'dav-offline'}
    else if(device==='locked-backend')value={error:'dav-conditional'}
    else
    if(!state&&[...pass].length<12)value={error:'dav-recovery-length'}
    else if(!state&&pass!==r.confirmation?.normalize('NFC'))value={error:'dav-recovery-mismatch'}
    else if(state){
     try{open('state.json',state.bytes,derive(pass,salt));value={scope:'test-scope',remote:true}}
     catch{value={error:'dav-recovery-key'}}
    }else{
     salt=crypto.randomBytes(16);key=derive(pass,salt);value={scope:'test-scope',remote:false}
    }
   }
   else if(op==='chatSyncObjectName')value='obj-'+crypto.createHmac('sha256',key).update('object-id:').update(Buffer.from(r.body,'base64')).digest('hex')
   else if(op==='chatSyncGet'){
    const f=files.get(name)
    value=!f?{code:404}:etag===f.etag?{code:304}:{code:200,etag:f.etag,body:open(name,f.bytes).toString('base64')}
   }else if(op==='chatSyncPut'){
    const f=files.get(name)
    if(name==='state.json'&&failCommit){failCommit=false;res.writeHead(503).end();return}
    if(name==='state.json'&&forced412){forced412--;value={code:412}}
    else if(f?etag!==f.etag:!!etag)value={code:412}
    else{
     const tag='"'+crypto.randomUUID()+'"'
     files.set(name,{etag:tag,bytes:seal(name,Buffer.from(r.body,'base64'))})
     if(name==='state.json'){
      puts++
      if(lostAck){lostAck=false;res.writeHead(503).end();return}
     }
     value={code:f?204:201,etag:tag}
    }
   }else throw Error('bad fixture op')
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));return
  }finally{attempts.set(device,count-1);inFlight--}
 }
 const p=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname))
 if(!p.startsWith(root+path.sep)||!fs.existsSync(p))return res.writeHead(404).end()
 res.writeHead(200,{'Content-Type':media[path.extname(p)]||'application/octet-stream'}).end(fs.readFileSync(p))
 }catch(e){console.error(e);res.writeHead(500).end()}
})
const phoneUA='Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const tabletUA='Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const timestamp=Date.now()-3600_000
const initial=(id='topic',state='done')=>({id,createdAt:timestamp,updatedAt:timestamp+300,title:'旅行安排',rootMessageId:'question-main',
 modelBinding:{connectionId:'deepseek',modelId:'deepseek-flash'},
 messages:[
 {id:'question-main',role:'user',parentId:null,selectedChildId:'answer-main',content:'去海边看日出',createdAt:timestamp,
 files:[{id:'a-document',name:'行程.txt',mimeType:'text/plain',size:13,isImage:false,serverId:'not-exported'}]},
 {id:'answer-main',role:'assistant',parentId:'question-main',createdAt:timestamp+300,model:'deepseek-flash',prefix:false,status:state,
 blocks:[{type:'text',text:state==='done'?'周六清晨出发。':'这段是失败前的正文'}],
 ...(state==='error'&&{error:{kind:'network',message:'provider internal key not exported',status:502}})}]})
const evolve=(base,suffix)=>{
 const s=structuredClone(base),last=s.messages.at(-1),at=timestamp+500+(suffix==='A'?2:3)
 last.selectedChildId='question-'+suffix
 s.updatedAt=at
 s.messages.push({id:'question-'+suffix,role:'user',parentId:last.id,selectedChildId:'answer-'+suffix,
 content:'继续规划 '+suffix,files:[],createdAt:at-1},
 {id:'answer-'+suffix,role:'assistant',parentId:'question-'+suffix,createdAt:at,model:'deepseek-flash',prefix:false,status:'done',
 blocks:[{type:'text',text:'各自离线续聊 '+suffix}]})
 return s
}
;(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await chromium.launch({executablePath:chrome,headless:true})
 async function device(name,w,h,ua){
  const page=await browser.newPage({viewport:{width:w,height:h},isMobile:true,hasTouch:true,userAgent:ua,locale:'zh-CN',deviceScaleFactor:1})
  page.setDefaultTimeout(12000)
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  await page.addInitScript(({name})=>{
   Object.defineProperty(navigator,'maxTouchPoints',{value:5})
   const model='deepseek-flash'
   window.fixtureRequests=[]
   window.webkit={messageHandlers:{seekDeck:{postMessage:async r=>{
    if(r.op.startsWith('chatSync')){
     const response=await fetch('/fixture',{method:'POST',body:JSON.stringify({...r,device:name})})
     if(!response.ok)throw Error('dav-transport')
     const parsed=await response.json()
     if(parsed.error)throw Error(parsed.error)
     return parsed
    }
    if(r.op==='status')return{ready:true,registry:true,officialKeyReady:true,mode:'official',format:'messages',model,epoch:'test'}
    if(r.op==='modelConnections')return{
      legacy:{connectionId:'deepseek',modelId:model},connections:[{id:'deepseek',label:'DeepSeek',kind:'official',
        base:'https://api.deepseek.com',format:'messages',hasKey:true}]}
    if(r.op==='location')return{status:'denied'}
    if(r.op==='chatContinuityPoll'&&(r.workId==='fixturepending'||r.id==='fixturepending'))
      return await new Promise(()=>{})
    if(r.op==='request'){
     window.fixtureRequests.push(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(r.body),c=>c.charCodeAt(0)))))
     const id=r.id,frames=[
      {type:'message_start',message:{id,model}},
      {type:'content_block_start',index:0,content_block:{type:'text',text:'独立重试的完整正文。'}},
      {type:'content_block_stop',index:0},
      {type:'message_delta',delta:{stop_reason:'end_turn'},usage:{input_tokens:4,output_tokens:5}},
      {type:'message_stop'}]
     const encode=t=>btoa(String.fromCharCode(...new TextEncoder().encode(t)))
     setTimeout(()=>{
      window.seekDeckReceive({id,type:'response',status:200,contentType:'text/event-stream'})
      window.seekDeckReceive({id,type:'data',data:encode(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join(''))})
      window.seekDeckReceive({id,type:'end'})
     },100)
     return true
    }
    return {}
   }}}}
  },{name})
  await page.goto(origin)
  await page.waitForFunction(()=>window.fixtureRequests!==undefined)
  return page
 }
 async function seed(page,session,active=false,asset=false){
  await page.evaluate(async ({session,active,asset})=>{
   const db=await new Promise((resolve,reject)=>{
    const r=indexedDB.open('chat-demo');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
   })
   const tx=db.transaction(['sessions','sessionSummaries','syncMarks','files'],'readwrite')
   const {id,title,createdAt,updatedAt,branch}=session
   tx.objectStore('sessions').put(session)
   tx.objectStore('sessionSummaries').put({id,title,createdAt,updatedAt,branch,fileIds:['a-document']})
   tx.objectStore('syncMarks').put({id,stamp:crypto.randomUUID(),deleted:false})
   if(asset)tx.objectStore('files').put({id:'a-document',blob:new Blob(['Test itinerary'],{type:'text/plain'})})
   await new Promise((r,j)=>{tx.oncomplete=r;tx.onerror=j});db.close()
   if(active)localStorage.setItem('chat-demo:last-open-session',id)
  },{session,active,asset})
 }
 const activate=(page,id,interval=300)=>page.evaluate(({id,interval})=>{
   localStorage.setItem('deck-chat-sync-v1',JSON.stringify({enabled:true,scope:'test-scope',show:true,interval}))
   if(id)localStorage.setItem('chat-demo:last-open-session',id)
 },{id,interval})
 async function read(page,store){
  return page.evaluate(async store=>{
   const db=await new Promise((r,j)=>{const q=indexedDB.open('chat-demo');q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
   const tx=db.transaction(store,'readonly')
   const data=await new Promise((r,j)=>{const q=tx.objectStore(store).getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
   db.close();return data
  },store)
 }
 async function until(fn){
  for(let i=0;i<150;i++){if(await fn())return;await new Promise(r=>setTimeout(r,125))}
  throw Error('condition timed out')
 }
 async function openForm(page){
   const settings=page.getByRole('button',{name:'设置',exact:true}).first()
   if(!await settings.isVisible().catch(()=>false))await page.getByRole('button',{name:'打开边栏',exact:true}).click()
   await settings.click()
   await page.getByText('数据管理',{exact:true}).last().click()
   await page.locator('[data-dav-advanced] > summary').click()
 }
 try{
  for(const [w,h,ua] of [[390,844,phoneUA],[1024,768,tabletUA]]){
   const draft=await device('offline-draft',w,h,ua)
   await openForm(draft)
   assert.equal(await draft.getByLabel('WebDAV 地址（HTTP / HTTPS）').count(),0)
   await draft.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true}).check()
   const address=()=>draft.getByLabel('WebDAV 地址（HTTP / HTTPS）')
   const directory=()=>draft.getByLabel('远程目录（选填）')
   const user=()=>draft.getByLabel('账号',{exact:true})
   await address().fill('http://nas.example.test/dav/')
   await directory().fill('备份/聊天')
   await user().fill('nas-test')
   if(out)await draft.screenshot({path:path.join(out,w<600?'webdav-http-iphone.png':'webdav-http-ipad.png')})
   await draft.getByLabel('WebDAV 密码',{exact:true}).fill('never-persist-dav-fixture')
   await draft.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
   await draft.getByRole('button',{name:'连接',exact:true}).click()
   await draft.getByText(/连接测试失败.*同步未启用/).waitFor()
   if(out)await draft.screenshot({path:path.join(out,w<600?'webdav-offline-iphone.png':'webdav-offline-ipad.png')})
   await draft.reload()
   await openForm(draft)
   await draft.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true}).check()
   assert.equal(await address().inputValue(),'http://nas.example.test/dav/')
   assert.equal(await directory().inputValue(),'备份/聊天')
   assert.equal(await user().inputValue(),'nas-test')
   assert.equal(await draft.getByLabel('WebDAV 密码',{exact:true}).inputValue(),'')
   assert.equal(await draft.getByLabel('恢复密码（独立于 WebDAV 密码）').inputValue(),'')
   assert.equal(await draft.evaluate(()=>localStorage.getItem('deck-chat-dav-draft-v1')),
    JSON.stringify({base:'http://nas.example.test/dav/',directory:'备份/聊天',user:'nas-test'}))
   assert.equal(await draft.evaluate(()=>JSON.parse(localStorage.getItem('deck-chat-sync-v1')??'{}').enabled===true),false)
   await draft.close()
  }
  for(const provider of ['123','fnos']){
   const a=await device('v2-'+provider+'-phone',390,844,phoneUA)
   const b=await device('v2-'+provider+'-pad',1024,768,tabletUA)
   const shared=initial()
   if(provider==='123'){
    shared.agentMode=true
    shared.messages[1].agentPlan={phase:'done',version:3,items:[
     {title:'安排行程',state:'done',accept:'提供出发时间',note:'已给出周六清晨的出发时间'}]}
   }
   await seed(a,shared,false,true)
   await openForm(a)
   await a.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true}).check()
   assert.equal(await a.getByLabel('同步方式').count(),0)
   await a.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://fixture.example.test/dav/')
   await a.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
   assert.equal(await a.getByLabel('再次输入恢复密码（仅创建时）').count(),0)
   await a.getByLabel('WebDAV 密码',{exact:true}).fill('synthetic-dav-password')
   if(out&&provider==='123')await a.screenshot({path:path.join(out,'webdav-v2-iphone.png')})
   await a.getByRole('button',{name:'连接',exact:true}).click()
   await a.getByRole('button',{name:'启用并合并',exact:true}).click()
   await until(()=>journals.get(provider)?.writes===1)
   const mainSwitch=a.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true})
   const savedPwd=a.getByLabel('WebDAV 密码',{exact:true})
   await until(async()=>await savedPwd.getAttribute('placeholder')==='••••••••••••')
   assert.equal(await savedPwd.inputValue(),'')
   await a.getByRole('button',{name:'显示内容'}).first().click()
   await until(async()=>await savedPwd.inputValue()==='synthetic-dav-password')
   await a.getByRole('button',{name:'隐藏内容'}).click()
   assert.equal(await savedPwd.inputValue(),'')
   await mainSwitch.uncheck()
   assert.equal(await savedPwd.count(),0)
   assert.equal(await a.evaluate(()=>JSON.parse(localStorage.getItem('deck-chat-sync-v1')).enabled),false)
   await mainSwitch.check()
   await until(async()=>await savedPwd.getAttribute('placeholder')==='••••••••••••')
   assert.equal(await a.evaluate(()=>JSON.parse(localStorage.getItem('deck-chat-sync-v1')).enabled),true)
   assert.equal(await a.evaluate(()=>Object.values(localStorage).join(' ').includes('synthetic-dav-password')),false)
   const remotePath=a.getByLabel('远程目录（选填）')
   const endpoint=a.getByLabel('WebDAV 地址（HTTP / HTTPS）')
   await remotePath.fill('新目录');await remotePath.press('Enter')
   await until(()=>connections.get('v2-'+provider+'-phone').directory==='新目录')
   await until(async()=>!await remotePath.isDisabled())
   await remotePath.fill('occupied');await remotePath.press('Enter')
   await a.getByRole('alert').filter({hasText:'目录非空'}).waitFor()
   assert.equal(await remotePath.inputValue(),'新目录')
   await endpoint.fill('https://fixture.example.test/new-dav/');await endpoint.press('Enter')
   await until(()=>connections.get('v2-'+provider+'-phone').base==='https://fixture.example.test/new-dav/')
   await until(async()=>!await endpoint.isDisabled())
   assert.equal(await remotePath.inputValue(),'新目录')
   await endpoint.fill('https://other.example.test/dav/');await endpoint.press('Enter')
   await a.getByText(/新地址指向 other.example.test/).waitFor()
   assert.equal(connections.get('v2-'+provider+'-phone').base,'https://fixture.example.test/new-dav/')
   await a.getByRole('button',{name:'取消',exact:true}).click()
   assert.equal(await endpoint.inputValue(),'https://fixture.example.test/new-dav/')
   if(out&&provider==='123'){
    await a.locator('[data-dav-advanced] section').evaluate(e=>e.scrollIntoView({block:'start'}))
    await a.screenshot({path:path.join(out,'webdav-unified-iphone.png')})
   }
   await openForm(b)
   await b.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true}).check()
   await b.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://fixture.example.test/dav/')
   await b.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
   await b.getByRole('button',{name:'连接',exact:true}).click()
   await b.getByRole('button',{name:'启用并合并',exact:true}).waitFor()
   if(out&&provider==='123'){
    await b.screenshot({path:path.join(out,'webdav-unified-join-ipad.png')})
    await b.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true}).evaluate(e=>e.scrollIntoView({block:'start'}))
    await b.screenshot({path:path.join(out,'webdav-unified-ipad.png')})
   }
   await b.getByRole('button',{name:'启用并合并',exact:true}).click()
   await until(async()=>(await read(b,'sessions')).some(x=>x.id==='topic'))
   const received=(await read(b,'sessions')).find(x=>x.id==='topic')
   assert.equal(received.agentMode,shared.agentMode)
   assert.deepEqual(received.messages[1].agentPlan,shared.messages[1].agentPlan)
   assert.equal(await b.evaluate(()=>localStorage.getItem('chat-demo:agent-scope-v1')),null)
   assert.equal((await read(b,'files')).length,0)
   await seed(a,evolve(shared,'A'));await seed(b,evolve(shared,'B'))
   await Promise.all([a.reload(),b.reload()])
   await until(()=>journals.get(provider)?.writes===3)
   await Promise.all([a.reload(),b.reload()])
   await until(async()=>(await read(a,'sessions')).some(x=>x.id.startsWith('sync-fork-'))&&
       (await read(b,'sessions')).some(x=>x.id.startsWith('sync-fork-')))
   const project=rows=>rows.map(x=>[x.id,x.messages.at(-1).id,x.agentMode]).sort()
   const av=project(await read(a,'sessions')), bv=project(await read(b,'sessions'))
   assert.deepEqual(av,bv)
   assert(av.every(row=>row[2]===shared.agentMode))
   assert.deepEqual(av.map(row=>row[1]).sort(),['answer-A','answer-B'])
   await Promise.all([a.reload(),b.reload()])
   await new Promise(r=>setTimeout(r,250))
   assert.equal(journals.get(provider).writes,3,'remote fork must not republish on reload')
   if(provider==='fnos'){
    const store=journals.get(provider)
    const addEvent=(chat,parents,ref,damaged=false)=>{
     const bytes=Buffer.from(JSON.stringify({chat,parents:parents.slice().sort(),ref}))
     const id='evt-'+journalTag('evt',bytes)
     const encrypted=seal(id,bytes)
     store.files.set(id,damaged?Buffer.alloc(32):encrypted)
     return {id,encrypted}
    }
    const addHealthy=id=>{
     const session=initial(id)
     session.messages[0].files=[]
     const bytes=Buffer.from(JSON.stringify({version:1,session,files:{}}))
     const name='obj-'+journalTag('obj',bytes)
     store.files.set(name,seal(name,bytes))
     return addEvent(id,[],name)
    }
    // The damaged parent is attributed only by the authenticated child.
    const topicHead=[...store.files.keys()].find(id=>id.startsWith('evt-'))
    const damaged=addEvent('topic',[topicHead],'obj-'+'d'.repeat(64),true)
    const deletion=addEvent('topic',[damaged.id],'deleted')
    addHealthy('healthy-inbound')
    const local=initial('healthy-outbound')
    await seed(a,local,false,true)
    await a.reload()
    await until(async()=>(await read(a,'sessions')).some(row=>row.id==='healthy-inbound'))
    await until(()=>store.writes===4)
    await openForm(a)
    await a.getByText('部分同步',{exact:true}).first().waitFor()
    const kept=(await read(a,'sessions')).find(row=>row.id==='topic')
    assert(kept,'an incomplete tombstone must not delete local chat')
    assert.equal(kept.messages.at(-1).id,av.find(row=>row[0]==='topic')[1])
    const unknown=addEvent('unknown',[],'obj-'+'e'.repeat(64),true)
    addHealthy('healthy-after-unknown')
    const notSent=initial('paused-outbound')
    await seed(a,notSent,false,true)
    await a.reload()
    await until(async()=>(await read(a,'sessions')).some(row=>row.id==='healthy-after-unknown'))
    await openForm(a)
    await a.getByText('部分同步',{exact:true}).first().waitFor()
    assert.equal(store.writes,4,'unknown corruption permits healthy imports but no remote writes')
    // Remove the unclassified fixture from the server and restart the peer.
    // It still joins with an explicitly labeled partial remote count.
    store.files.delete(unknown.id)
    const newPeer=await device('v2-fnos-join',390,844,phoneUA)
    await openForm(newPeer)
    await newPeer.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true}).check()
    await newPeer.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://fixture.example.test/dav/')
    await newPeer.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
    await newPeer.getByRole('button',{name:'连接',exact:true}).click()
    await newPeer.getByText(/有变更尚未完整可见/).waitFor()
    await newPeer.getByRole('button',{name:'启用并合并',exact:true}).click()
    await until(async()=>(await read(newPeer,'sessions')).some(row=>row.id==='healthy-inbound'))
    assert(!(await read(newPeer,'sessions')).some(row=>row.id==='topic'))
    await newPeer.getByText('部分同步',{exact:true}).first().waitFor()
    store.files.set(damaged.id,damaged.encrypted)
    await a.reload()
    await until(async()=>(await read(a,'syncBases')).some(row=>row.id==='topic'&&row.remote===deletion.id))
    assert(!(await read(a,'sessions')).some(row=>row.id==='topic'))
    await newPeer.close()
   }
   const gallery=initial('card-sync-only')
   gallery.messages[0].files=[]
   const id='render_'+('1'.repeat(32))
   gallery.messages[1].renderRevisions=[{id,revision:1,kind:'html',source:'<main>Original card</main>'}]
   gallery.messages[1].deliveryRefs=[{kind:'render',id}]
   gallery.messages[1].artifactTools=true
   const cardSource=async page=>(await read(page,'sessions')).find(row=>row.id===gallery.id)?.messages[1].renderRevisions[0].source
   await seed(a,gallery)
   const baseWrites=journals.get(provider).writes
   await a.reload()
   await until(()=>journals.get(provider).writes===baseWrites+1)
   await b.reload()
   await until(async()=>await cardSource(b)==='<main>Original card</main>')
   const localA=structuredClone(gallery),localB=structuredClone(gallery)
   localA.messages[1].renderRevisions[0].source='<main>Device A</main>'
   localB.messages[1].renderRevisions[0].source='<main>Device B</main>'
   await seed(b,localB)
   await seed(a,localA)
   await a.reload()
   await until(()=>journals.get(provider).writes===baseWrites+2)
   await b.reload()
   await openForm(b)
   await b.getByText(/同一张渲染卡片在多台设备上有不同改动/).waitFor()
   assert.equal(await cardSource(a),'<main>Device A</main>')
   assert.equal(await cardSource(b),'<main>Device B</main>')
   assert.equal(journals.get(provider).writes,baseWrites+2)
   assert.equal((await read(b,'sessions')).filter(x=>x.branch?.parentSessionId===gallery.id).length,0)
   console.log('Card-only WebDAV conflict kept both devices without another journal event or conversation fork')
   await a.close();await b.close()
   console.log('Journal '+provider+' fixture: create, join, encrypted attachments, concurrent convergence; no state overwrite')
  }
  const blocked=await device('v2-occupied-phone',390,844,phoneUA)
  await openForm(blocked)
  await blocked.getByRole('switch',{name:'WebDAV 实时数据同步',exact:true}).check()
  await blocked.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://fixture.example.test/dav/')
  await blocked.getByLabel('远程目录（选填）').fill('occupied')
  await blocked.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
  await blocked.getByRole('button',{name:'连接',exact:true}).click()
  await blocked.getByRole('alert').filter({hasText:'目录非空'}).waitFor()
  assert.equal(journals.get('occupied').created,false)
  await blocked.close()
  console.log('PASS')
 }finally{await browser.close();server.close()}
})().catch(err=>{console.error(err);server.close();process.exitCode=1})
