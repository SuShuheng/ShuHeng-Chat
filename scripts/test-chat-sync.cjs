const { chromium }=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const crypto=require('node:crypto')
const [assets,chrome,out]=process.argv.slice(2)
const root=path.resolve(assets)
const media={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'}
const files=new Map(), journals=new Map()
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
     case 'chatSyncConfig':result={};break
     case 'chatSyncConnect':
      if(r.recovery!==recoveryFixture)result={error:'dav-recovery-key'}
      else if(r.mode==='journal-create'){
       const remote=store.created;store.created=true;result={scope:provider,journal:true,remote}
      }else if(r.mode==='journal-join'&&store.created)result={scope:provider,journal:true,remote:true}
      else result={error:'dav-journal-no-library'}
      break
     case 'chatSyncJournalTag':result=journalTag('evt',Buffer.from(r.body,'base64'));break
     case 'chatSyncJournalList':result=[...store.files.keys()].filter(k=>k.startsWith('evt-'));break
     case 'chatSyncObjectName':result='obj-'+journalTag('obj',Buffer.from(r.body,'base64'));break
     case 'chatSyncGet':
      assert.notEqual(name,'state.json');assert.equal(etag,undefined)
      result=store.files.has(name)?{code:200,body:open(name,store.files.get(name)).toString('base64')}:{code:404}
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
   const address=()=>draft.getByLabel('WebDAV 地址（HTTP / HTTPS）')
   const directory=()=>draft.getByLabel('远程目录（选填）')
   const user=()=>draft.getByLabel('账号',{exact:true})
   await address().fill('http://nas.example.test/dav/')
   await directory().fill('备份/聊天')
   await user().fill('nas-test')
   await draft.getByText('HTTP 地址会尝试升级为 HTTPS，不会明文发送密码。',{exact:true}).scrollIntoViewIfNeeded()
   if(out)await draft.screenshot({path:path.join(out,w<600?'webdav-http-iphone.png':'webdav-http-ipad.png')})
   await draft.getByLabel('WebDAV 密码',{exact:true}).fill('never-persist-dav-fixture')
   await draft.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
   await draft.getByRole('button',{name:'测试连接',exact:true}).click()
   await draft.getByText(/连接测试失败.*同步未启用/).waitFor()
   if(out)await draft.screenshot({path:path.join(out,w<600?'webdav-offline-iphone.png':'webdav-offline-ipad.png')})
   await draft.reload()
   await openForm(draft)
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
   await seed(a,shared,false,true)
   await openForm(a)
   await a.getByLabel('同步方式').selectOption('journal-create')
   await a.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://fixture.example.test/dav/')
   await a.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
   await a.getByLabel('再次输入恢复密码（仅创建时）').fill(recoveryFixture)
   if(out&&provider==='123')await a.screenshot({path:path.join(out,'webdav-v2-iphone.png')})
   await a.getByRole('button',{name:'创建同步库并测试',exact:true}).click()
   await a.getByRole('button',{name:'启用并合并',exact:true}).click()
   await until(()=>journals.get(provider)?.writes===1)
   await openForm(b)
   await b.getByLabel('同步方式').selectOption('journal-join')
   await b.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://fixture.example.test/dav/')
   await b.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
   await b.getByRole('button',{name:'测试连接',exact:true}).click()
   await b.getByRole('button',{name:'启用并合并',exact:true}).waitFor()
   if(out&&provider==='123')await b.screenshot({path:path.join(out,'webdav-v2-ipad.png')})
   await b.getByRole('button',{name:'启用并合并',exact:true}).click()
   await until(async()=>(await read(b,'sessions')).some(x=>x.id==='topic'))
   assert.equal((await read(b,'files')).length,0)
   await seed(a,evolve(shared,'A'));await seed(b,evolve(shared,'B'))
   await Promise.all([a.reload(),b.reload()])
   await until(()=>journals.get(provider)?.writes===3)
   await Promise.all([a.reload(),b.reload()])
   await until(async()=>(await read(a,'sessions')).some(x=>x.id.startsWith('sync-fork-'))&&
       (await read(b,'sessions')).some(x=>x.id.startsWith('sync-fork-')))
   const project=rows=>rows.map(x=>[x.id,x.messages.at(-1).id]).sort()
   const av=project(await read(a,'sessions')), bv=project(await read(b,'sessions'))
   assert.deepEqual(av,bv)
   assert.deepEqual(av.map(row=>row[1]).sort(),['answer-A','answer-B'])
   await Promise.all([a.reload(),b.reload()])
   await new Promise(r=>setTimeout(r,250))
   assert.equal(journals.get(provider).writes,3,'remote fork must not republish on reload')
   await a.close();await b.close()
   console.log('Journal '+provider+' fixture: create, join, encrypted attachments, concurrent convergence; no state overwrite')
  }
  const first=await device('password-creator',390,844,phoneUA)
  await openForm(first)
  await first.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://nas.example.test/dav/')
  await first.getByLabel('远程目录（选填）').fill('备份/聊天')
  const pwd=first.getByLabel('恢复密码（独立于 WebDAV 密码）')
  const confirmation=first.getByLabel('再次输入恢复密码（仅创建时）')
  const test=first.getByRole('button',{name:'测试连接',exact:true})
  await pwd.fill('short');await test.click()
  await first.getByText('创建同步库时，恢复密码至少 12 个字符。可使用中文长短语。',{exact:true}).waitFor()
  await pwd.fill(recoveryFixture);await confirmation.fill('密码两次不一样啦');await test.click()
  await first.getByText('两次输入的恢复密码不一致。',{exact:true}).waitFor()
  await confirmation.fill(recoveryFixture);await test.click()
  await first.getByRole('button',{name:'启用并合并',exact:true}).click()
  await until(()=>puts===1)
  assert.equal(JSON.parse(open('state.json',files.get('state.json').bytes)).revision,1)
  assert(!files.get('state.json').bytes.includes(Buffer.from(recoveryFixture)))
  await first.close()
  const second=await device('password-restore',1024,768,tabletUA)
  await openForm(second)
  await second.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://nas.example.test/dav/')
  const secondPwd=second.getByLabel('恢复密码（独立于 WebDAV 密码）')
  const secondTest=second.getByRole('button',{name:'测试连接',exact:true})
  await secondPwd.fill('故意输错恢复密码的测试长短语');await secondTest.click()
  await second.getByText('无法解锁，请输入创建同步库时设置的恢复密码。',{exact:true}).waitFor()
  assert.equal(puts,1,'wrong password must not write any state')
  await secondPwd.fill(recoveryFixture);await secondTest.click()
  await second.getByRole('button',{name:'启用并合并',exact:true}).waitFor()
  await second.close()
  const unsafe=await device('locked-backend',390,844,phoneUA)
  await openForm(unsafe)
  await unsafe.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://nas.example.test/dav/')
  await unsafe.getByRole('button',{name:'测试连接',exact:true}).click()
  await unsafe.getByText(/为避免多台设备覆盖聊天/).waitFor()
  assert.equal(await unsafe.getByRole('button',{name:'启用并合并',exact:true}).count(),0)
  await unsafe.close()
  files.clear();puts=0
  console.log('Password UI: short/mismatched/wrong rejected; Chinese passphrase restores empty library without overwrite')
  const a=await device('A',390,844,phoneUA)
  const b=await device('B',1024,768,tabletUA)
  const s=initial()
  await seed(a,s,false,true)
  forced412=1
  await activate(a)
  await a.reload()
  await until(()=>puts===1)
  assert(!files.get('state.json').bytes.includes(Buffer.from('旅行安排')))
  const manifest=JSON.parse(open('state.json',files.get('state.json').bytes))
  const record=JSON.parse(open(manifest.records.topic,files.get(manifest.records.topic).bytes))
  assert.equal(record.session.messages[0].files[0].serverId,null)
  assert(record.files['a-document'].parts.length===1)
  await activate(b)
  await b.reload()
  await until(async()=>(await read(b,'sessions')).some(x=>x.id==='topic'))
  assert.equal((await read(b,'files')).length,0,'originals remain lazy')
  assert.equal((await read(b,'syncFiles')).length,1)
  const transient=initial('unfinished','streaming')
  transient.messages[1].chatRecovery={id:'fixturepending',format:'messages',model:'deepseek-flash',baseBlocks:0}
  await seed(a,transient)
  await a.reload()
  await new Promise(r=>setTimeout(r,750))
  assert.equal(JSON.parse(open('state.json',files.get('state.json').bytes)).records.unfinished,undefined)
  await seed(a,evolve(s,'A'));await seed(b,evolve(s,'B'))
  await Promise.all([a.reload(),b.reload()])
  await until(()=>puts>=2)
  await new Promise(r=>setTimeout(r,350))
  await Promise.all([a.reload(),b.reload()])
  await until(()=>puts>=3)
  await Promise.all([a.reload(),b.reload()])
  await until(async()=>(await read(a,'sessions')).some(x=>x.branch?.parentSessionId==='topic')&&
   (await read(b,'sessions')).some(x=>x.branch?.parentSessionId==='topic'))
  const restored=(await read(b,'sessions')).filter(x=>x.id==='topic'||x.branch?.parentSessionId==='topic')
  assert(restored.some(x=>x.messages.at(-1).id==='answer-A'))
  assert(restored.some(x=>x.messages.at(-1).id==='answer-B'))
  console.log('WebDAV converged after CAS race; originals lazy; unfinished turn excluded')
  const original=restored.find(x=>x.id==='topic')
  const third=evolve(original,'C')
  await seed(b,third)
  const before=puts
  failCommit=true
  await b.reload()
  await new Promise(r=>setTimeout(r,850))
  assert.equal(puts,before,'failed transaction did not publish a partial snapshot')
  lostAck=true
  await b.reload()
  await until(()=>puts===before+1)
  await b.reload()
  await until(async()=>(await read(b,'syncBases')).some(x=>x.id==='topic'&&!x.staged))
  assert.equal((await read(b,'sessions')).filter(x=>x.branch?.parentSessionId==='topic').length,1,'lost acknowledgment cannot create a false conflict')
  assert.equal(peak,1,'no concurrent operations on one mock device')
  console.log('Failed writes stay staged; lost acknowledgement reconciles without a duplicate branch')
  await a.close();await b.close()
  const left=await device('timer-left',390,844,phoneUA)
  const right=await device('timer-right',1024,768,tabletUA)
  await activate(left,undefined,5);await activate(right,undefined,5)
  await Promise.all([left.reload(),right.reload()])
  await until(async()=>(await read(left,'sessions')).some(s=>s.id==='topic')&&
    (await read(right,'sessions')).some(s=>s.id==='topic'))
  const localOne=initial('timer-one'),localTwo=initial('timer-two')
  await seed(left,localOne);await seed(right,localTwo)
  // No reload, manual sync click, online event, or change event: the timer
  // itself must discover both upload and download work.
  await until(async()=>(await read(left,'sessions')).some(s=>s.id==='timer-two')&&
    (await read(right,'sessions')).some(s=>s.id==='timer-one'))
  console.log('Foreground timer uploaded and downloaded finished changes on both devices')
  await left.close();await right.close()
  const p=await device('phone',390,844,phoneUA),t=await device('tablet',1024,768,tabletUA)
  for(const page of [p,t]){
   const retry=initial('retry-topic','error');retry.messages[0].files=[]
   await seed(page,retry,true)
   await page.reload()
   await page.getByText('这段是失败前的正文',{exact:true}).waitFor()
   await page.getByRole('button',{name:'重试',exact:true}).click()
   await page.getByText('独立重试的完整正文。',{exact:true}).waitFor()
   const rows=await read(page,'sessions')
   assert.equal(rows.find(x=>x.id==='retry-topic').messages.at(-1).status,'error')
   assert.equal(rows.find(x=>x.branch?.parentSessionId==='retry-topic').messages.at(-1).status,'done')
   const [sent]=await page.evaluate(()=>window.fixtureRequests)
   assert(JSON.stringify(sent).includes('去海边看日出')&&!JSON.stringify(sent).includes('这段是失败前的正文'))
  }
  console.log('UI to follow',out)
  if(out){
   for(const [page,name] of [[p,'iphone'],[t,'ipad']]){
    const settings=page.getByRole('button',{name:'设置',exact:true}).first()
    if(!await settings.isVisible().catch(()=>false)){
      const opener=page.getByRole('button',{name:/打开边栏|展开侧栏|打开侧栏|打开侧边栏|显示侧栏|侧边栏/}).first()
      if(await opener.count())await opener.click()
      else await page.locator('button[aria-label]').first().click()
    }
    await settings.click()
    await page.getByText('数据管理',{exact:true}).last().click()
    await page.locator('[data-dav-advanced] > summary').click()
    await page.getByRole('heading',{name:'WebDAV 实时数据同步'}).waitFor()
    await page.screenshot({path:path.join(out,name+'-webdav-settings-top.png')})
    await page.getByLabel('WebDAV 地址（HTTP / HTTPS）').fill('https://nas.example.test/dav/')
    await page.getByLabel('再次输入恢复密码（仅创建时）').scrollIntoViewIfNeeded()
    await page.getByLabel('远程目录（选填）').fill('备份/聊天')
    const directory=page.getByLabel('远程目录（选填）')
    await directory.evaluate(el=>el.scrollIntoView({block:'center'}))
    await page.screenshot({path:path.join(out,name+'-webdav-directory.png')})
    await page.getByLabel('恢复密码（独立于 WebDAV 密码）').fill(recoveryFixture)
    await page.getByRole('button',{name:'测试连接',exact:true}).click()
    await page.getByRole('button',{name:'启用并合并',exact:true}).waitFor()
    await page.getByLabel('前台检测频率').selectOption('5')
    lag=220
    await page.getByRole('button',{name:'启用并合并',exact:true}).click()
    await page.keyboard.press('Escape')
    if(!await page.locator('[data-dav-sidebar]').isVisible().catch(()=>false)){
      const reopen=page.getByRole('button',{name:'打开边栏',exact:true})
      if(await reopen.isVisible().catch(()=>false))await reopen.click()
    }
    await page.locator('[data-dav-sidebar]').waitFor()
    const footer=page.locator('div').filter({has:page.locator('[data-dav-sidebar]')}).last()
    const yellow=page.locator('[data-dav-sidebar][data-sync-status=syncing]')
    await yellow.getByText('同步中',{exact:true}).waitFor()
    await page.screenshot({path:path.join(out,name+'-dav-status-syncing.png')})
    const clips={syncing:await footer.screenshot()}
    lag=5
    const green=page.locator('[data-dav-sidebar][data-sync-status=online]')
    await green.getByText('在线',{exact:true}).waitFor()
    clips.online=await footer.screenshot()
    const deviceName=name==='iphone'?'phone':'tablet'
    offlineDevices.add(deviceName)
    await page.evaluate(()=>window.dispatchEvent(new Event('online')))
    const red=page.locator('[data-dav-sidebar][data-sync-status=offline]')
    await red.getByText('离线',{exact:true}).waitFor()
    clips.offline=await footer.screenshot()
    await until(()=>(offlineHits.get(deviceName)||0)>=2)
    assert(await red.isVisible(),'a retry while disconnected must stay red')
    offlineDevices.delete(deviceName)
    // Reconnect through foreground polling, not a manual sync or online event.
    await green.waitFor()
    const sheet=await browser.newPage({viewport:{width:420,height:370},deviceScaleFactor:1,locale:'zh-CN'})
    const names={offline:'离线',syncing:'同步中',online:'在线'}
    await sheet.setContent('<style>body{margin:20px;font:14px system-ui;background:#fff;color:#182033}h1{font-size:17px;margin:0 0 14px}figure{display:flex;align-items:center;gap:10px;margin:0 0 10px}img{display:block;width:226px;height:auto;max-height:70px;object-fit:contain;object-position:left;border:1px solid #e7e9ef;border-radius:8px}figcaption{font-size:12px;color:#344052}</style><h1>'+
      (name==='iphone'?'iPhone':'iPad')+' · 侧栏同步状态</h1>'+['offline','syncing','online'].map(k=>
      '<figure><img src="data:image/png;base64,'+clips[k].toString('base64')+'"><figcaption>'+names[k]+'</figcaption></figure>').join(''))
    await sheet.locator('img').evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())))
    await sheet.screenshot({path:path.join(out,name+'-dav-status-strip.png')})
    await sheet.close()
    await green.click()
    const details=page.locator('[data-dav-advanced]')
    await details.waitFor({state:'attached'})
    if(await details.getAttribute('open')===null)await details.locator('summary').click()
    const interval=page.getByLabel('前台检测频率')
    await interval.scrollIntoViewIfNeeded()
    assert.deepEqual(await page.getByLabel('前台检测频率').locator('option').evaluateAll(options=>options.map(x=>Number(x.value))),[5,15,30,60,120,300])
    await page.screenshot({path:path.join(out,name+'-webdav-settings.png')})
   }
  }
  console.log('PASS')
 }finally{await browser.close();server.close()}
})().catch(err=>{console.error(err);server.close();process.exitCode=1})
