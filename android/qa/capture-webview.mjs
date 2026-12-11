import { setTimeout as sleep } from 'node:timers/promises'
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const [adb,serial,dir]=process.argv.slice(2)
const shell=(...args)=>execFileSync(adb,['-s',serial,'shell',...args],{encoding:'utf8'}).trim()
const [page]=await (await fetch('http://127.0.0.1:9224/json')).json()
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let seq=0;const pending=new Map()
ws.onmessage=e=>{const v=JSON.parse(e.data);pending.get(v.id)?.(v);pending.delete(v.id)}
const call=(method,params={})=>new Promise(r=>{pending.set(++seq,r);ws.send(JSON.stringify({id:seq,method,params}))})
const evalJS=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result
try{
 for(const [name,width,height,density] of [['Android-phone',1080,1920,440],['Android-tablet',1600,1920,240]]){
   shell('wm','size',width+'x'+height);shell('wm','density',String(density))
   shell('am','start','-n','top.sushuheng.seekdeck/.MainActivity')
   await sleep(4000)
   console.log(name,await evalJS('({visible:document.visibilityState,width:innerWidth,height:innerHeight,excerpt:document.body.innerText.slice(0,160)})'))
   const shot=await call('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false})
   if(!shot.result?.data)throw new Error(JSON.stringify(shot))
   writeFileSync(dir+'/'+name+'.png',Buffer.from(shot.result.data,'base64'))
 }
}finally{ws.close()}
