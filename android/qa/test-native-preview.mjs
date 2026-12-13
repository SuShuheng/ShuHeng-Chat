import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'

// Disposable emulator only. The debug build has a separate application ID;
// use adb forward tcp:9286 localabstract:webview_devtools_remote_<its PID>.
const [serial,dir]=process.argv.slice(2)
assert.match(serial,/^emulator-\d+$/)
// Precondition: read-only x86_64 Android 15 emulator with test-only
// 780x1688 @ 320dpi screen, isolated debug application and no network.
// adb shell wm size 780x1688; adb shell wm density 320
// node android/qa/test-native-preview.mjs emulator-5596 /tmp/preview-qa
const app='top.sushuheng.seekdeck.gripqa'
const call=(...args)=>execFileSync('adb',['-s',serial,...args],{encoding:'utf8'}).trim()
const shell=(...args)=>call('shell',...args)
assert.equal(call('forward','--list').split('\n').some(row=>row.startsWith(serial+' tcp:9286 localabstract:webview_devtools_remote_'+shell('pidof',app))),true)
const pages=await (await fetch('http://127.0.0.1:9286/json')).json()
const ws=new WebSocket(pages.find(p=>p.url==='https://appassets.androidplatform.net/index.html').webSocketDebuggerUrl)
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
let seq=0;const calls=new Map()
ws.onmessage=({data})=>{const r=JSON.parse(data);if(calls.has(r.id)){calls.get(r.id)(r);calls.delete(r.id)}}
const send=(method,params={})=>new Promise(r=>{calls.set(++seq,r);ws.send(JSON.stringify({id:seq,method,params}))})
const ev=async code=>{
 const r=await send('Runtime.evaluate',{expression:code,returnByValue:true,awaitPromise:true})
 if(r.result?.exceptionDetails)throw new Error(JSON.stringify(r.result.exceptionDetails))
 return r.result?.result?.value
}
const waitFor=async (expression,ms=10000)=>{
 const end=Date.now()+ms
 do{try{if(await ev(expression))return}catch{};await sleep(200)}while(Date.now()<end)
 throw new Error('UI condition not reached: '+expression)
}
const shot=name=>writeFileSync(dir+'/'+name+'.png',execFileSync('adb',['-s',serial,'exec-out','screencap','-p'],{maxBuffer:8000000}))
const click=async selector=>{
 await waitFor(`document.querySelector('${selector}')?.getClientRects().length`)
 await ev(`document.querySelector('${selector}').click()`)
}
const load=async()=>{
 const db=await new Promise((resolve,reject)=>{
   const request=indexedDB.open('chat-demo')
   request.onupgradeneeded=()=>request.transaction.abort()
   request.onsuccess=()=>resolve(request.result)
   request.onerror=()=>reject(request.error)
 })
 const now=Date.now()
 const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
 const row={id:'grip-fixture',title:'预览手势测试',createdAt:now,updatedAt:now}
 const content=['```html','<title>武汉 · 今日天气</title><style>html{color:#eff8ff;background:linear-gradient(145deg,#172a45,#345379);font:16px/1.6 system-ui}body{margin:0;padding:32px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;min-height:100vh}h1{font-size:76px;font-weight:300;margin:0;line-height:1.1}b{color:#fce59b}aside{color:#a9d0f0;font-size:12px}</style><strong>武汉 · 洪山区</strong><section><h1>8° <b>☀</b></h1>多云，午后转晴<aside>北风 2 级　相对湿度 64%</aside></section><aside>示例天气 · 仅用于测试</aside>','```'].join('\n')
 tx.objectStore('sessionSummaries').put({...row,fileIds:[]})
 tx.objectStore('sessions').put({...row,rootMessageId:'q',messages:[
  {id:'q',role:'user',content:'生成天气卡片',parentId:null,selectedChildId:'a',createdAt:now,files:[]},
  {id:'a',role:'assistant',parentId:'q',createdAt:now,status:'done',model:'deepseek-flash',prefix:false,blocks:[{type:'text',text:content}]},
 ]})
 await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject})
 db.close()
 localStorage.setItem('chat-demo:code-auto-open-html','false')
 localStorage.setItem('chat-demo:locale','zh-CN')
}
const pane='document.querySelector("[data-preview-expand]")?.getClientRects().length'
const full='document.querySelector("#conversation-details")?.dataset.expandedPreview==="true"'
const chat='!!document.querySelector("[data-page=chat]")'
const show=async()=>{
 await waitFor('Array.from(document.querySelectorAll("[data-kind=html] button")).some(b=>b.textContent==="预览")')
 await ev('Array.from(document.querySelectorAll("[data-kind=html] button")).find(b=>b.textContent==="预览").click()')
 await waitFor(pane)
}
const enter=async()=>{
 await click('[data-preview-expand]')
 await waitFor(full)
 await sleep(500)
}
const handle=label=>{
 shell('uiautomator','dump','/sdcard/preview-layout.xml')
 const xml=shell('cat','/sdcard/preview-layout.xml')
 const match=xml.match(new RegExp('<node [^>]*class="android.widget.ImageButton"[^>]*content-desc="'+label+'"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"'))
 assert(match,'No native handle: '+label)
 const [x,y,right,bottom]=match.slice(1).map(Number)
 assert(right>x&&bottom>y)
 assert.equal(right-x,80,'40dp hit width stays independent of app zoom')
 const cx=Math.round(x+(right-x)*.31),cy=Math.round((y+bottom)/2)
 console.log('native '+label+' bounds',x,y,right,bottom)
 return {swipe:()=>shell('input','swipe',cx,cy,cx+Math.round((right-x)*4),cy+1,230),tap:()=>shell('input','tap',cx,cy)}
}
try{
 mkdirSync(dir,{recursive:true})
 assert(shell('wm','size').includes('780x1688'))
 assert(shell('wm','density').includes('320'))
 await waitFor('!!document.querySelector(".glass-app")')
 await ev('('+load.toString()+')()')
 await send('Page.reload')
 await sleep(1700)
 await click('[data-glass-tab=history]')
 await click('[data-session-id=grip-fixture]')
 await show()
 await enter()
 const zoom=async z=>{
  await ev(`document.querySelector('.glass-app').style.setProperty('--app-page-zoom', '${z}')`)
  await sleep(400)
 }
 await zoom(.7)
 shot('android-70-full')
 handle('退出全屏').tap()
 await waitFor(pane)
 await zoom(1.2)
 await enter()
 shot('android-120-full')
 shell('input','keyevent','KEYCODE_BACK')
 await waitFor(pane)
 await zoom(1)
 await enter()
 shell('wm','size','1688x780')
 await waitFor('innerWidth>innerHeight')
 await sleep(1000)
 shot('android-landscape')
 handle('退出全屏').swipe()
 await waitFor(pane)
 shell('wm','size','780x1688')
 await waitFor('innerWidth<innerHeight')
 await sleep(800)
 // Leave the DOM handle in the accessibility route, but deliberately remove
 // its measurable geometry to reproduce an early/invalid layout frame.
 await ev(`document.head.appendChild(document.createElement('style')).textContent='[data-right-pane-grip]{display:none!important}'`)
 await enter()
 shot('android-native-full')
 handle('退出全屏').swipe()
 await waitFor(pane)
 await sleep(850)
 shot('android-native-pane')
 handle('返回对话').swipe()
 await waitFor(chat)
 console.log('PASS: two ADB swipes over the actual native renderer')
} catch(e){
 console.error('Native preview test failed in isolated emulator')
 throw e
} finally{ws.close();shell('wm','size','780x1688')}
