import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const adb=process.argv[2], serial=process.argv[3] ?? 'emulator-5582'
const shell=(...args)=>execFileSync(adb,['-s',serial,'shell',...args],{encoding:'utf8'}).trim()
const [page]=await (await fetch('http://127.0.0.1:9224/json')).json()
assert.match(page.url,/^https:\/\/appassets\.androidplatform\.net\/index\.html/)
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
let seq=0
const calls=new Map()
ws.onmessage=({data})=>{const r=JSON.parse(data);if(calls.has(r.id)){calls.get(r.id)(r);calls.delete(r.id)}}
const evaluate=async expression=>{
 const id=++seq, response=new Promise(resolve=>calls.set(id,resolve))
 ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}))
 const result=await Promise.race([response,sleep(9000).then(()=>{throw new Error('CDP or bridge timeout')})])
 if(result.result?.exceptionDetails)throw new Error(JSON.stringify(result.result.exceptionDetails))
 return result.result?.result?.value
}
const request=value=>evaluate('window.webkit.messageHandlers.seekDeck.postMessage('+JSON.stringify(value)+')')
try{
 const current=await request({op:'appUpdateLocalStatus'})
 assert.equal(current.currentBuild,'1')
 assert.equal((await request({op:'status'})).registry,true)
 await request({op:'modelConnectionSave',kind:'custom',id:'fixture',label:'Android QA fixture',base:'https://127.0.0.1:9443',format:'completions',secret:'qa-fixture-key'})
 const connections=await request({op:'modelConnections'})
 assert.equal(connections.connections.find(c=>c.id==='fixture').hasKey,true)
 assert.ok(!JSON.stringify(connections).includes('qa-fixture-key'))
 shell('pm','grant','top.sushuheng.seekdeck','android.permission.POST_NOTIFICATIONS')
 const id=crypto.randomUUID(), turn=crypto.randomUUID(), epoch=(await request({op:'status'})).epoch
 await request({op:'androidTurnStart',taskId:turn})
 await request({op:'request',id,route:'/anthropic/v1/messages',epoch,format:'completions',purpose:'default',method:'POST',durableChat:true,
   target:{connectionId:'fixture',modelId:'fixture-chat'},body:Buffer.from(JSON.stringify({model:'placeholder',stream:true,messages:[{role:'user',content:'QA fixture only'}]})).toString('base64')})
 await sleep(4000)
 const start=await request({op:'chatContinuityPoll',id,cursor:0})
 assert.equal(start.events[0].status,200)
 let startBody=start.events.filter(x=>x.data).map(x=>Buffer.from(x.data,'base64').toString()).join('')
 assert.match(startBody,/fixture started/);assert.doesNotMatch(startBody,/continued in background/)
 shell('input','keyevent','KEYCODE_HOME')
 await sleep(3000)
 assert.match(shell('dumpsys','activity','services','top.sushuheng.seekdeck'),/isForeground=true/)
 await sleep(19000)
 // Check the on-device journal before resuming the Activity. The reply must
 // already exist while the WebView is not in the foreground.
 const journal=shell('run-as','top.sushuheng.seekdeck','cat','no_backup/chat-streams/'+id+'.stream')
 const events=journal.split('\n').map(JSON.parse), result=events.filter(x=>x.data).map(x=>Buffer.from(x.data,'base64').toString()).join('')
 assert.match(result,/continued in background/);assert.equal(events.at(-1).type,'end')
 shell('am','start','-n','top.sushuheng.seekdeck/.MainActivity')
 await sleep(1000)
 const recovered=await request({op:'chatContinuityPoll',id,cursor:start.cursor})
 assert.equal(recovered.state,'done');assert.ok(recovered.events.length>0)
 await request({op:'chatContinuityAck',id})
 await request({op:'androidTurnEnd',taskId:turn})
 console.log('PASS: Android installation, real WebView bridge, encrypted credential metadata, foreground notification service, socket and on-device result after HOME, journal replay and acknowledgement.')
}finally{ws.close()}
