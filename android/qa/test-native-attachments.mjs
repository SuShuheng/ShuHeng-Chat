/*
 * Native Android attachment flow on a disposable Android 15 emulator.
 * Configure adb forward tcp:29324 localabstract:webview_devtools_remote_<pid> to the QA WebView.
 * Put fixture.png in DCIM and fixture.pdf in Downloads; warm up camera if it is a fresh install.
 * Optional --stall tests a hung SAF import using the fixtures/stalled-documents provider.
 * Usage: node android/qa/test-native-attachments.mjs <adb> <emulator-serial>
 */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
const [adb,serial]=process.argv.slice(2)
const run=(...args)=>execFileSync(adb,['-s',serial,...args],{encoding:'utf8'})
const shell=(...args)=>run('shell',...args)
const [tab]=await (await fetch('http://127.0.0.1:29324/json')).json()
const ws=new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
const pending=new Map()
let seq=0
ws.onmessage=({data})=>{const r=JSON.parse(data);pending.get(r.id)?.(r);pending.delete(r.id)}
const cdp=(method,params)=>new Promise((resolve,reject)=>{
 const id=++seq
 const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout'))},15000)
 pending.set(id,r=>{clearTimeout(timer);if(r.error||r.result?.exceptionDetails)reject(new Error(JSON.stringify(r.error??r.result.exceptionDetails)));else resolve(r.result.result.value)})
 ws.send(JSON.stringify({id,method,params}))
})
const ev=expression=>cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
const ask=q=>ev('window.webkit.messageHandlers.seekDeck.postMessage('+JSON.stringify(q)+')')
const until=async (f,condition)=>{for(let i=0;i<15;i++){const value=await f();if(value)return value;await sleep(500)}throw Error(condition)}
const pick=value=>ev(`(() => {window.pickQA={};window.webkit.messageHandlers.seekDeck.postMessage(${JSON.stringify(value)}).then(r=>pickQA.value=r,e=>pickQA.error=String(e));return true})()`)
const result=()=>until(()=>ev("pickQA.value || (pickQA.error && {error:pickQA.error})"),'picker never responded')
const UI=()=>{
 shell('uiautomator','dump','/sdcard/shuchat-native-qa.xml')
 return [...run('exec-out','cat','/sdcard/shuchat-native-qa.xml').matchAll(/<node\b[^>]+>/g)].map(([tag])=>Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([,key,val])=>[key,val])))
}
const tap=(node)=>{
 const b=node.bounds.match(/\d+/g).map(Number)
 shell('input','touchscreen','tap',Math.round((b[0]+b[2])/2),Math.round((b[1]+b[3])/2))
}
const find=async (p,label)=>until(()=>{try{return UI().find(p)}catch{return null}},label)
const downloads=async()=>{
 if(UI().some(n=>n.text==='fixture.pdf'))return;
 tap(await find(n=>n['content-desc']==='Show roots','Files roots'));await sleep(650)
 tap(await find(n=>n.text==='Downloads','Downloads root'));await sleep(650)
}
const check=async (file,expected,type)=>{
 assert.match(file.id,/^[a-f0-9-]{36}$/)
 assert.ok(file.size>0)
 assert.equal(file.type,type)
 if(expected)assert.equal(file.name,expected)
 const buffers=[]
 const size=192*1024
 for(let offset=0;offset<file.size;offset+=size){
  const length=Math.min(size,file.size-offset)
  const part=Buffer.from((await ask({op:'readAttachmentChunk',id:file.id,offset,length})).data,'base64')
  assert.equal(part.length,length)
  buffers.push(part)
 }
 assert.equal(await ask({op:'releaseAttachment',id:file.id}),true)
 await assert.rejects(ask({op:'readAttachmentChunk',id:file.id,offset:0,length:1}))
 return Buffer.concat(buffers)
}
try{
 await until(()=>ev('!!document.querySelector("textarea")'),'WebView not ready')
 assert.equal((await ask({op:'status'})).attachmentSources,true)
 const menuButton="document.querySelector('button[aria-haspopup=menu][aria-label*=Upload]')"
 await until(()=>ev('!!'+menuButton),'visible attachment menu button not found')
 await ev(menuButton+'.click()')
 const labels=await until(()=>ev("document.querySelectorAll('[role=menuitem]').length===3 && Array.from(document.querySelectorAll('[role=menuitem]')).map(n=>n.textContent.trim())"),'three visible source choices not rendered')
 assert.equal(new Set(labels).size,3)
 if(process.argv[4]==='--check-menu'){
  console.log('PASS: visible attachment source menu in Android WebView — '+labels.join(', '))
  process.exitCode=0
 }else if(process.argv[4]==='--stall'){
  await ev(menuButton+'.click()')
  const startImport=async requestId=>{
   await pick({op:'pickAttachment',source:'files',accept:'application/pdf',requestId})
   tap(await find(n=>n['content-desc']==='Show roots','SAF roots for fixture'))
   await sleep(650)
   tap(await find(n=>n.text==='StallFixture','debug-only stalled provider root'))
   await sleep(650)
   tap(await find(n=>n.text==='Stall.pdf','debug-only stalled document'))
   await until(()=>shell('run-as','top.sushuheng.seekdeck','find','cache/attachment-staging','-type','f').trim(),'provider never opened and staged its test pipe')
   assert.equal(await ev('Boolean(pickQA.value || pickQA.error)'),false)
  }
  const cancelled=crypto.randomUUID()
  await startImport(cancelled)
  const started=Date.now()
  assert.equal(await ask({op:'cancelAttachment',requestId:cancelled}),true)
  assert.match((await result()).error,/attachment-picker-failed/)
  assert.ok(Date.now()-started<4000,'cancel blocked waiting for stalled provider')
  await until(()=>!shell('run-as','top.sushuheng.seekdeck','find','cache/attachment-staging','-type','f').trim(),
      'stalled stage file survived cancellation')
  await startImport(crypto.randomUUID())
  const watchdog=Date.now()+85_000
  while(Date.now()<watchdog&&!await ev('Boolean(pickQA.value || pickQA.error)'))await sleep(1000)
  assert.match((await result()).error,/attachment-picker-failed/)
  await until(()=>!shell('run-as','top.sushuheng.seekdeck','find','cache/attachment-staging','-type','f').trim(),
      'stalled stage file survived timeout')
  console.log('PASS: infinite provider pipe cancels promptly and the native 75s watchdog reclaims a second stalled stage')
 }else{
 await ev(menuButton+'.click()')

 const pdf='fixture.pdf'
 await pick({op:'pickAttachment',source:'files',accept:'image/*,application/pdf'})
 await downloads()
 tap(await find(n=>n.text===pdf,'PDF not selectable in native Files'))
 let reply=await result()
 assert.equal(reply.files?.length,1,JSON.stringify(reply))
 let b=await check(reply.files[0],pdf,'application/pdf')
 assert.ok(b.toString().startsWith('%PDF'))
 await pick({op:'pickAttachment',source:'photos'})
 tap(await find(n=>/icon_thumbnail|photo_thumbnail/.test(n['resource-id'])||n['content-desc']?.startsWith('Photo, taken'),'no seeded photo in system Photos picker'))
 tap(await find(n=>n['resource-id']?.endsWith('/button_add')||/^Add( \(1\))?$/.test(n.text),'confirm one photo'))
 reply=await result()
 assert.equal(reply.files?.length,1,JSON.stringify(reply))
 b=await check(reply.files[0],null,'image/png')
 assert.equal(b.subarray(1,4).toString(),'PNG')
 await pick({op:'pickAttachment',source:'camera'})
 tap(await find(n=>/shutter_button/.test(n['resource-id'])||/take photo|shutter/i.test(n['content-desc']),'native camera shutter'))
 tap(await find(n=>/done_button|btn_done|btn_accept|confirm/.test(n['resource-id'])||/done|accept|confirm/i.test(n['content-desc']),'native camera confirmation'))
 reply=await result()
 assert.equal(reply.files?.length,1,JSON.stringify(reply))
 b=await check(reply.files[0],null,'image/jpeg')
 assert.equal(b.readUInt16BE(0),0xffd8)
 await pick({op:'pickAttachment',source:'files',accept:'image/*,application/pdf'})
 await downloads()
 await find(n=>n.text===pdf,'cancelable file picker')
 shell('input','keyevent','KEYCODE_BACK')
 assert.deepEqual(await result(),{files:[]})
 const first=crypto.randomUUID(), second=crypto.randomUUID()
 await pick({op:'pickAttachment',source:'files',accept:'image/*,application/pdf',requestId:first})
 await downloads()
 await find(n=>n.text===pdf,'scoped cancel file picker')
 assert.equal(await ask({op:'cancelAttachment',requestId:second}),true)
 assert.equal(await ev('Boolean(pickQA.value || pickQA.error)'),false)
 assert.equal(await ask({op:'cancelAttachment',requestId:first}),true)
 assert.match((await result()).error,/attachment-picker-failed/)
 await until(()=>ev("document.visibilityState==='visible'"),'native picker did not close on cancel')
 await pick({op:'pickAttachment',source:'files',accept:'image/*,application/pdf',requestId:second})
 await downloads()
 tap(await find(n=>n.text===pdf,'PDF after prior cancellation'))
 reply=await result()
 assert.equal(reply.files?.length,1,JSON.stringify(reply))
 assert.equal(await ask({op:'cancelAttachment',requestId:first}),true)
 assert.equal((await ask({op:'readAttachmentChunk',id:reply.files[0].id,offset:0,length:4})).data,Buffer.from('%PDF').toString('base64'))
 assert.equal(await ask({op:'cancelAttachment',requestId:second}),true)
 await assert.rejects(ask({op:'readAttachmentChunk',id:reply.files[0].id,offset:0,length:1}))

 console.log('PASS: visible three-source menu, native Files PDF, Photos PNG, virtual-camera JPEG, chunks and release, scoped cancellation and isolated stale request IDs')
 }
}finally{ws.close()}
