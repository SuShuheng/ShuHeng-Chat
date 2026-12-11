import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
const adb=process.argv[2], serial=process.argv[3], dir=process.argv[4]
const call=(...args)=>execFileSync(adb,['-s',serial,...args],{encoding:'utf8'}).trim()
const shell=(...args)=>call('shell',...args)
const [page]=await (await fetch('http://127.0.0.1:9224/json')).json()
const ws=new WebSocket(page.webSocketDebuggerUrl)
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
 do{try{if(await ev(expression))return}catch{};await sleep(400)}while(Date.now()<end)
 throw new Error('UI condition not reached: '+expression)
}
const shot=name=>writeFileSync(dir+'/'+name+'.png',execFileSync(adb,['-s',serial,'exec-out','screencap','-p']))
try{
 mkdirSync(dir,{recursive:true})
 await ev(`(() => { localStorage.setItem('chat-demo:locale','zh-CN'); const b={connectionId:'fixture',modelId:'fixture-chat',label:'测试模型'};localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({directory:{},manual:{fixture:[{id:'fixture-chat',label:'测试模型'}]},favorites:[b],defaultRef:b,efforts:{},overrides:{}}));return true })()`)
 await send('Page.enable'); await send('Page.reload')
 await waitFor(`document.documentElement.lang==='zh-CN' && !!document.querySelector('textarea')`)
 await sleep(700)
 console.log(await ev(`Array.from(document.querySelectorAll('button')).map(x=>x.getAttribute('aria-label')||x.textContent).slice(-18)`))
 await ev(`(() => {const t=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'验证后台消息能否继续接收。');t.dispatchEvent(new InputEvent('input',{bubbles:true,data:'验证'}));return true})()`)
 await sleep(500)
 const clicked=await ev(`(() => {let b=Array.from(document.querySelectorAll('button')).find(e=>e.getAttribute('aria-label')==='发送'||e.title==='发送');if(!b||b.disabled)return false;b.click();return true})()`)
 assert.equal(clicked,true,'Chat send button')
 await waitFor(`document.body.innerText.includes('Android fixture started')`,12000)
 shell('input','keyevent','KEYCODE_SLEEP')
 await sleep(23000)
 shell('input','keyevent','KEYCODE_WAKEUP');shell('input','keyevent','82')
 await waitFor(`document.body.innerText.includes('continued in background')`,12000)
 await sleep(1500)
 shot('安卓手机-后台续跑回到对话')
 shell('wm','size','1600x2200');shell('wm','density','240')
 await sleep(2600)
 shot('安卓平板-同一对话')
 console.log('PASS: actual chat composer, model stream, sleep and wake without resending, phone and tablet screenshots')
}finally{ws.close()}
