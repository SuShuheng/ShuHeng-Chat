// Run against a disposable QA emulator with the issuing CA trusted via QA_CA_CERT.
// The server certificate must include IP SAN 127.0.0.1; provide its matching key.
// adb reverse tcp:29443 tcp:29443; adb forward tcp:29224 localabstract:webview_devtools_remote_<pid>
// node test-magpie-search.mjs <server cert PEM> <server key PEM>
import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const [cert, key] = process.argv.slice(2).map(p => readFileSync(p))
const queries = ['Android fixture query A', 'Android fixture query B']
const sources = queries.map((_, i) => 'https://example.com/android-magpie-result-' + (i + 1))
let searches = 0
const chatBodies = [], errors = []
const server = createServer({cert, key}, async (req, res) => {
  try {
    if (req.method !== "POST") return res.writeHead(404).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (req.url === '/gateway/mcp/magpie/web-search' || req.url === '/mcp/magpie/web-search') {
      if (body.id === undefined) {
        errors.push('Request is missing JSON-RPC id (old bug: HTTP 202 without results)')
        return res.writeHead(202).end()
      }
      assert.equal(req.url, '/gateway/mcp/magpie/web-search')
      assert.equal(req.method, 'POST')
      assert.match(req.headers['content-type'], /^application\/json(?:;|$)/)
      assert.equal(req.headers.authorization, 'Bearer test-magpie-key')
      assert.match(req.headers.accept, /application\/json, text\/event-stream/)
      assert.equal(req.headers['mcp-protocol-version'], '2025-06-18')
      const i = searches++
      assert.ok(i < queries.length)
      assert.deepEqual(body, {jsonrpc:'2.0', id:1, method:'tools/call',
        params:{name:'web_search',arguments:{query:queries[i],count:8}}})
      const reply = {jsonrpc:'2.0',id:1,result:{content:[{
        type:'text',text:'1. Fixture source '+(i+1)+' \u2014 '+sources[i]+'\nA source snippet.'
      }]}}
      if (i === 0) return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(reply))
      return res.writeHead(200, {'Content-Type':'text/event-stream'}).end('event: message\ndata: '+JSON.stringify(reply)+'\n\n')
    }
    if (req.url !== '/gateway/v1/chat/completions') return res.writeHead(404).end()
    if (!body.stream) return res.writeHead(200, {'Content-Type':'application/json'}).end(
      JSON.stringify({model:body.model,choices:[{message:{role:'assistant',content:'Fixture title'},finish_reason:'stop'}]}))
    if (JSON.stringify(body.messages).includes("Produce a concise chat title")) {
      const title = {model:body.model,choices:[{index:0,delta:{content:"Fixture"},finish_reason:"stop"}]}
      return res.writeHead(200, {"Content-Type":"text/event-stream"}).end("data: "+JSON.stringify(title)+String.fromCharCode(10,10)+"data: [DONE]"+String.fromCharCode(10,10))
    }
    const i = chatBodies.push(body)-1
    const call = i < queries.length
    const toolName = 'shuheng_web_search'
    if (call) assert.ok(body.tools.some(t=>t.function?.name===toolName))
    const delta = call ? {tool_calls:[{index:0,id:'fixture_'+i,type:'function',function:{
      name:toolName,arguments:JSON.stringify({query:queries[i]})
    }}]} : {content:'Magpie Android search fixture complete.'}
    const frame = {model:body.model,choices:[{index:0,delta,finish_reason:call?'tool_calls':'stop'}]}
    res.writeHead(200, {'Content-Type':'text/event-stream'}).end('data: '+JSON.stringify(frame)+'\n\ndata: [DONE]\n\n')
  } catch (error) {
    errors.push(error.message)
    res.writeHead(500).end()
  }
})
await new Promise((resolve,reject)=>server.once('error',reject).listen(29443,'127.0.0.1',resolve))
let ws
try {
  const [page] = await (await fetch('http://127.0.0.1:29224/json')).json()
  assert.match(page.url,/^https:\/\/appassets\.androidplatform\.net\//)
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
  let seq=0
  const pending = new Map()
  ws.onmessage=({data})=>{const msg=JSON.parse(data);pending.get(msg.id)?.(msg);pending.delete(msg.id)}
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq
    const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout: '+method))},10000)
    pending.set(id,result=>{clearTimeout(timeout);resolve(result)})
    ws.send(JSON.stringify({id,method,params}))
  })
  const ev=async expression=>{
    const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if(r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails))
    return r.result?.result?.value
  }
  const until=async (expression, ms=25000)=>{
    const end=Date.now()+ms
    while(Date.now()<end){
      if(errors.length) throw new Error(errors.join('; '))
      if(await ev(expression)) return
      await sleep(250)
    }
    throw new Error('Timed out: '+expression+'; searches='+searches+'; chats='+chatBodies.length)
  }
  await until('!!document.querySelector("textarea")')
  const request=value=>ev('window.webkit.messageHandlers.seekDeck.postMessage('+JSON.stringify(value)+')')
  const connectionId='magpie'
  await request({op:'modelConnectionSave',id:connectionId,kind:'magpie',label:'Magpie QA',
    base:'https://127.0.0.1:29443/gateway/v1',format:'completions',secret:'test-magpie-key'})
  const configured = await request({op:'modelConnections'})
  assert.ok(configured.connections.find(c=>c.id===connectionId)?.hasKey)
  await ev(`(() => {
    localStorage.setItem('chat-demo:locale','zh-CN')
    const b={connectionId:'magpie',modelId:'fixture/model',label:'Fixture'}
    localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({defaultRef:b,favorites:[b],directory:{magpie:[{id:b.modelId}]},manual:{},efforts:{},overrides:{}}))
    localStorage.setItem('chat-demo:tool-limit','2')
    return true
  })()`)
  await send('Page.reload')
  await until(`document.documentElement?.lang==='zh-CN' && !!document.querySelector('textarea') &&
    Array.from(document.querySelectorAll('button')).some(b=>b.getAttribute('aria-label')==='\u667a\u80fd\u641c\u7d22')`)
  await ev(`(() => {
    const buttons=Array.from(document.querySelectorAll('button'))
    const s=buttons.find(b=>b.getAttribute('aria-label')==='\u667a\u80fd\u641c\u7d22')
    if(s.getAttribute('aria-pressed')!=='true')s.click()
    const t=document.querySelector('textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Please search for public fixture sources.')
    t.dispatchEvent(new InputEvent('input',{bubbles:true}))
    return true
  })()`)
  const sendButton=`Array.from(document.querySelectorAll('button')).find(b=>b.getAttribute('aria-label')==='\u53d1\u9001'||b.title==='\u53d1\u9001')`
  await until(`!!(${sendButton})&&!((${sendButton}).disabled)`)
  await ev(`(${sendButton}).click()`)
  await until(`document.body?.innerText.includes('Magpie Android search fixture complete.')`)
  assert.equal(searches,2)
  assert.equal(chatBodies.length,3)
  assert.ok(JSON.stringify(chatBodies[1].messages).includes(sources[0]))
  assert.ok(JSON.stringify(chatBodies[2].messages).includes(sources[1]))
  assert.deepEqual(errors,[])
  console.log('PASS: real Android composer and native bridge; two Magpie JSON-RPC searches (JSON + SSE) returned sources to the model.')
} finally {
  ws?.close()
  server.closeAllConnections()
  server.close()
}
