import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

const url = process.argv[2] || 'http://127.0.0.1:9224'
const screenshot = process.argv[3]
const [tab] = await (await fetch(url+'/json')).json()
const ws = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
let seq=0
const calls=new Map()
ws.onmessage=event=>{
  const reply=JSON.parse(event.data)
  if(calls.has(reply.id)){calls.get(reply.id)(reply);calls.delete(reply.id)}
}
const cdp=(method,params={})=>new Promise(resolve=>{
  calls.set(++seq,resolve)
  ws.send(JSON.stringify({id:seq,method,params}))
})
const evaluate=async expression=>{
  const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  if(r.result?.exceptionDetails)throw Error(r.result.exceptionDetails.text)
  return r.result?.result?.value
}
try{
  const result=await evaluate(`(async()=>{
    const c=document.createElement('canvas');c.width=1200;c.height=320
    const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height)
    g.fillStyle='black';g.font='58px sans-serif';g.fillText('中文 Chat 测试 2026',70,115);g.fillText('离线识别 / Hello world 750G',70,220)
    const body=c.toDataURL('image/png').split(',')[1]
    const send=(kind,body)=>window.webkit.messageHandlers.seekDeck.postMessage({op:'prepareVisionFile',id:crypto.randomUUID(),kind,body})
    const recognized=await send('imageOCR',body)
    const raster=await send('image',body)
    g.fillStyle='white';g.fillRect(0,0,c.width,c.height)
    const blank=await send('imageOCR',c.toDataURL('image/png').split(',')[1])
    return {recognized,rasterCount:raster.images?.length,hasRasterText:typeof raster.text==='string',blank,online:navigator.onLine}
  })()`)
  assert.equal(result.online,false,'must exercise first recognition with network disabled')
  const flat=result.recognized.text.replace(/\s+/g,'')
  for(const value of ['中文','Chat','测试','2026','离线识别','Hello','world','750G'])assert.ok(flat.includes(value),result.recognized.text)
  assert.equal(result.rasterCount,1)
  assert.equal(result.hasRasterText,false)
  assert.equal(result.blank.text,'')
  console.log('PASS: actual offline ML Kit Chinese+English+digits, blank image, vision branch returns image')
  console.log(result.recognized.text)
  if(screenshot){
    await evaluate(`(()=>{
      const layer=document.createElement('section');layer.style.cssText='position:fixed;inset:0;z-index:2147483647;background:#f7f8fa;color:#161920;display:grid;place-content:center;padding:28px;font:16px system-ui';
      const title=document.createElement('h2');title.textContent='书蘅 Chat · 本机 OCR 验证';
      const pre=document.createElement('pre');pre.textContent=${JSON.stringify(result.recognized.text)};pre.style.cssText='white-space:pre-wrap;background:white;padding:20px;border-radius:18px';
      const note=document.createElement('p');note.textContent='Android 模拟器 · 已断网 · 中英混排测试图';
      layer.append(title,pre,note);document.body.append(layer);
      return true
    })()`)
    const r=await cdp('Page.captureScreenshot',{format:'png'})
    writeFileSync(screenshot,Buffer.from(r.result.data,'base64'))
  }
}finally{ws.close()}
