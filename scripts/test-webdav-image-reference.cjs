const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const [dir,executablePath]=process.argv.slice(2)
const root=path.resolve(dir)
const key=crypto.randomBytes(32)
const encoded=new Map(), log=[]
const tag=(prefix,bytes)=>crypto.createHmac('sha256',key).update(prefix).update(bytes).digest('hex')
const pack=(name,data)=>{
 const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce)
 cipher.setAAD(Buffer.from(name)); return Buffer.concat([nonce,cipher.update(data),cipher.final(),cipher.getAuthTag()])
}
const unpack=(name,record)=>{
 const decipher=crypto.createDecipheriv('aes-256-gcm',key,record.subarray(0,12))
 decipher.setAAD(Buffer.from(name));decipher.setAuthTag(record.subarray(-16))
 return Buffer.concat([decipher.update(record.subarray(12,-16)),decipher.final()])
}
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'}
const server=http.createServer(async(req,res)=>{
 try{
  const {pathname}=new URL(req.url,'http://127.0.0.1')
  if(pathname==='/dav-test'){
   let body='';for await(const s of req)body+=s
   const msg=JSON.parse(body)
   assert.equal(msg.scope,'shared')
   const {op,name,device}=msg
   const bytes=Buffer.from(msg.body??'','base64')
   log.push({op,name,device})
   let response
   if(op==='chatSyncJournalList')response=[...encoded.keys()].filter(n=>n.startsWith('evt-'))
   else if(op==='chatSyncJournalTag')response=tag('event',bytes)
   else if(op==='chatSyncObjectName')response='obj-'+tag('object',bytes)
   else if(op==='chatSyncGet')response=encoded.has(name)?{code:200,body:unpack(name,encoded.get(name)).toString('base64')}:{code:404}
   else if(op==='chatSyncPut'){
    if(encoded.has(name))assert.deepEqual(unpack(name,encoded.get(name)),bytes)
    else encoded.set(name,pack(name,bytes))
    response={code:201}
   }else throw Error(op)
   res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(response))
  }
  const local=path.resolve(root,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)))
  if(!local.startsWith(root+path.sep)||!fs.existsSync(local))return res.writeHead(404).end()
  return res.writeHead(200,{'Content-Type':mime[path.extname(local)]??'application/octet-stream'}).end(fs.readFileSync(local))
 }catch(e){console.error(e);res.writeHead(500).end()}
})
const until=async pred=>{
 for(let i=0;i<120;i++){const result=await pred();if(result)return result;await new Promise(r=>setTimeout(r,125))}
 throw Error('condition timed out')
}
;(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
 try {
  async function device(name,phone){
   const p=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1024,height:768},
    isMobile:phone,hasTouch:true,locale:'zh-CN',
    userAgent:phone?'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1':
       'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/137.0.0.0 Safari/537.36'})
   p.on('pageerror',e=>console.error(name,e))
   await p.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
   await p.addInitScript(({name,phone})=>{
    localStorage.setItem('chat-demo:locale','zh-CN')
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({
     defaultRef:{connectionId:'other',modelId:'fixture/chat'},favorites:[{connectionId:'other',modelId:'fixture/chat'}],
     directory:{other:[{id:'fixture/chat',supportsVision:true}]},manual:{},known:{},efforts:{},overrides:{},
    }))
    if(!phone){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=800}
    const raster=(seed)=>{
     const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64
     const context=canvas.getContext('2d');const image=context.createImageData(64,64)
     for(let p=0;p<4096;p++){
      image.data.set([(p*(seed+7))%256,(p>>2)*(p+seed)%256,(p>>3)*(seed+11)%256,255],p*4)
     }
     context.putImageData(image,0,0);return canvas.toDataURL('image/png')
    }
    window.fixtureRaster=raster
    window.davImageCalls=[]
    window.davModelCalls=[]
    window.webkit={messageHandlers:{seekDeck:{postMessage:async r=>{
     if(r.op.startsWith('chatSync')){
      const res=await fetch('/dav-test',{method:'POST',body:JSON.stringify({...r,device:name})})
      if(!res.ok)throw Error('dav-transport'); return await res.json()
     }
     if(r.op==='status')return {ready:true,registry:true,officialKeyReady:false,mode:'custom',format:'messages',model:'fixture/chat',epoch:'fixture'}
     if(r.op==='modelConnections')return {connections:[
      {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:false},
      {id:'other',kind:'custom',label:'Custom',base:'https://chat.example.invalid/v1',format:'messages',hasKey:true},
      {id:'magpie',kind:'magpie',label:'Magpie',base:'https://magpie.example.invalid',format:'completions',hasKey:true}
     ],legacy:{connectionId:'other',modelId:'fixture/chat'}}
     if(r.op==='location')return {status:'denied'}
     if(r.op==='prepareVisionFile')return [r.body]
     if(r.op==='magpieImageRun'){
      window.davImageCalls.push(r)
      return {images:[{dataUrl:raster(name==='tablet'?31:43),width:64,height:64}]}
     }
     if(r.op!=='request')return {}
     const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(r.body),c=>c.charCodeAt(0))))
     window.davModelCalls.push(body)
     const user=JSON.stringify(body.messages?.filter(m=>m.role==='user').at(-1)?.content)
     const instructions=/同步编辑|引用生成/.test(user??'')
     const active=r.purpose==='turnTitle'||!body.tools?.some(t=>t.name==='shuheng_image')||!instructions
     const frames=[{type:'message_start',message:{id:r.id,model:'fixture/chat'}},...(active?
      [{type:'content_block_start',index:0,content_block:{type:'text',text:'图片操作已完成。'}}]:
      [{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'fixture-tool',name:'shuheng_image',input:{}}},
       {type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:JSON.stringify({
        action:user.includes('引用生成')?'generate':'edit',prompt:'Apply the requested visual change',
        source:999})}}]),
      {type:'content_block_stop',index:0},
      {type:'message_delta',delta:{stop_reason:active?'end_turn':'tool_use'}},{type:'message_stop'}]
     setTimeout(()=>{
      const encoder=new TextEncoder(),s=encoder.encode(frames.map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''))
      window.seekDeckReceive({id:r.id,type:'response',status:200,contentType:'text/event-stream'})
      window.seekDeckReceive({id:r.id,type:'data',data:btoa(String.fromCharCode(...s))})
      window.seekDeckReceive({id:r.id,type:'end'})
     },25)
     return true
    }}}}
   },{name,phone})
   await p.goto(origin)
   await p.waitForFunction(()=>window.seekDeckUIReady===true)
   return p
  }
  const a=await device('phone',true), b=await device('tablet',false)
  const fixture=await a.evaluate(async()=>{
   const photo=window.fixtureRaster(13), artwork=window.fixtureRaster(23)
   const blob=new Blob([Uint8Array.from(atob(photo.split(",")[1]),c=>c.charCodeAt(0))],{type:"image/png"})
   const at=Date.now()-5000
   const db=await new Promise((r,j)=>{const q=indexedDB.open('chat-demo');q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
   const tx=db.transaction(['sessions','sessionSummaries','syncMarks','files'],'readwrite')
   const row={id:'synced-images',title:'WebDAV 图片回归',createdAt:at,updatedAt:at+2}
   tx.objectStore('sessions').put({...row,rootMessageId:'q1',modelBinding:{connectionId:'other',modelId:'fixture/chat'},
    messages:[{id:'q1',selectedChildId:'a1',role:'user',parentId:null,createdAt:at,content:'第 1 轮原始图',files:[
     {id:'source-photo',name:'source-photo.png',mimeType:'image/png',size:blob.size,isImage:true,localVision:true,serverId:null}]},
    {id:'a1',role:'assistant',parentId:'q1',createdAt:at+2,status:'done',prefix:false,model:'fixture/chat',
     blocks:[{type:'text',text:'图片操作已完成。'}],
     imageJob:{state:'complete',request:{model:'codex/gpt-image-2',prompt:'初始参考图',n:1},images:[{dataUrl:artwork,width:64,height:64}]}}]})
   tx.objectStore('sessionSummaries').put({...row,fileIds:['source-photo']})
   tx.objectStore('syncMarks').put({id:row.id,stamp:crypto.randomUUID(),deleted:false})
   tx.objectStore('files').put({id:'source-photo',blob})
   await new Promise((r,j)=>{tx.oncomplete=r;tx.onerror=j})
   db.close()
   return {photo,artwork}
  })
  assert(fixture.photo.length>512&&fixture.artwork.length>512)
  const enable=p=>p.evaluate(()=>{localStorage.setItem('deck-chat-sync-v1',JSON.stringify({enabled:true,scope:'shared',journal:true,interval:5}))
   localStorage.setItem('chat-demo:last-open-session','synced-images')})
  const dbRead=(page,store,id)=>page.evaluate(({store,id})=>new Promise((r,j)=>{
   const q=indexedDB.open('chat-demo')
   q.onerror=()=>j(q.error);q.onsuccess=()=>{const db=q.result,tx=db.transaction(store,'readonly')
    const read=tx.objectStore(store).get(id)
    read.onerror=()=>j(read.error);read.onsuccess=()=>{const value=read.result
     if(store==='files')r(Boolean(value));else r(value)
     db.close()}}
  }),{store,id})
  await enable(a);await a.reload()
  await until(()=>[...encoded.keys()].some(k=>k.startsWith('evt-')))
  await enable(b);await b.reload()
  await until(async()=>(await dbRead(b,'sessions','synced-images'))?.messages[1]?.imageJob?.images[0]?.dataUrl===fixture.artwork)
  await b.reload()
  const send=async(p,value)=>{const field=p.locator('textarea:visible').first();await field.fill(value);await p.getByRole('button',{name:'发送',exact:true}).click()}
  await send(b,'把第 1 轮第 2 张图改成蓝色，同步编辑')
  const executed=await until(()=>b.evaluate(()=>window.davImageCalls[0])).catch(async e=>{console.error(await b.evaluate(()=>({text:document.body.innerText,model:window.davModelCalls.map(x=>({tools:x.tools?.map(t=>t.name),count:x.messages?.length}))})));throw e})
  assert.equal(executed.source,fixture.artwork,'edit uses exact decrypted historic generated image')
  const uploaded=b.getByRole('button',{name:'source-photo.png',exact:true})
  await uploaded.click()
  await b.getByRole('button',{name:'引用到下一轮',exact:true}).click()
  await b.getByAltText('image-reference.png',{exact:true}).waitFor()
  assert.equal(await b.evaluate(()=>window.davImageCalls.length),1,'quoting must not contact image provider')
  assert.equal(await dbRead(b,'files','source-photo'),true,'remote original lazily cached as Blob')
  await send(b,'基于本轮上传的第 1 张图生成图，引用生成')
  const generated=await until(()=>b.evaluate(()=>window.davImageCalls[1]))
  assert.equal(generated.source,fixture.photo,'generate with a reference uses uploaded remote bytes')
  assert(log.some(x=>x.device==='tablet'&&x.op==='chatSyncGet'&&x.name?.startsWith('obj-')))
  const remoteOutput=await b.evaluate(()=>window.fixtureRaster(31))
  await until(async()=>{
   const session=await dbRead(a,'sessions','synced-images')
   return session?.messages.length===6&&session.messages.at(-1).imageJob?.images[0]?.dataUrl===remoteOutput
  })
  const final=await dbRead(a,'sessions','synced-images')
  assert.equal(final.messages.at(-2).files[0].name,'image-reference.png')
  await a.reload()
  const sendMobile=async (p,value)=>{const field=p.locator('textarea:visible').first();await field.fill(value);await p.getByRole('button',{name:'发送',exact:true}).click()}
  await sendMobile(a,'把第 3 轮第 2 张图改成橙色，同步编辑')
  const back=await until(()=>a.evaluate(()=>window.davImageCalls[0]))
  assert.equal(back.source,remoteOutput,'original device edits generated pixels from the receiver')
  console.log('PASS WebDAV two-device image references: encrypted originals, exact historical edit, local draft quote, reference generation, and reverse sync/edit')
 } finally {await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1})
