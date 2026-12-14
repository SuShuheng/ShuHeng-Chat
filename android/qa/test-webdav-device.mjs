import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createDecipheriv,createCipheriv,createHmac,pbkdf2Sync,randomBytes } from 'node:crypto'
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs'
import { createServer } from 'node:https'
import { setTimeout as sleep } from 'node:timers/promises'
const [adb,serial,credentials,out,formFactor="phone"]=process.argv.slice(2)
const scopeRoot='ShuHengChat-Sync-v2', bodies=new Map(), collections=new Set()
const call=(...args)=>execFileSync(adb,['-s',serial,...args])
const runName=Date.now().toString(36)
const server=createServer({cert:readFileSync(credentials+'/cert.pem'),key:readFileSync(credentials+'/key.pem')},async(req,res)=>{
 try{
  assert.equal(req.headers.authorization,'Basic '+Buffer.from('qa-device:sample-dav-password').toString('base64'))
  const p=new URL(req.url,'https://fixture.local').pathname
  const parent=p.slice(0,p.lastIndexOf('/')+1), chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  switch(req.method){
   case 'MKCOL':
    if(collections.has(p)){res.writeHead(405).end();break}
    collections.add(p);res.writeHead(201).end();break
   case 'PROPFIND':
    assert.equal(req.headers.depth,'1')
    if(!collections.has(p)){res.writeHead(404).end();break}
    res.writeHead(207,{'Content-Type':'application/xml'})
    res.end('<d:multistatus xmlns:d="DAV:">'+[p,...bodies.keys()].filter(k=>k.startsWith(p)&&!k.slice(p.length).includes('/')).map(k=>'<d:response><d:href>'+k+'</d:href></d:response>').join('')+'</d:multistatus>')
    break
   case 'PUT':
    assert(collections.has(parent));assert.equal(req.headers['if-none-match'],'*')
    if(bodies.has(p)){res.writeHead(412).end();break}
    bodies.set(p,Buffer.concat(chunks));res.writeHead(201).end();break
   case 'GET':
    if(!bodies.has(p)){res.writeHead(404).end();break}
    res.writeHead(200).end(bodies.get(p));break
   case 'DELETE':bodies.delete(p);res.writeHead(204).end();break
   default:throw Error('unexpected method')
  }
 }catch(e){console.error(e.message);res.writeHead(400).end()}
})
await new Promise(r=>server.listen(18443,'127.0.0.1',r))
let ws
try{
 const pages=await (await fetch('http://127.0.0.1:9224/json')).json()
 const page=pages.find(p=>p.url.endsWith('/index.html'))
 assert(page)
 ws=new WebSocket(page.webSocketDebuggerUrl)
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j})
 let seq=0;const calls=new Map()
 ws.onmessage=({data})=>{const m=JSON.parse(data);if(calls.has(m.id)){calls.get(m.id)(m);calls.delete(m.id)}}
 const send=(method,params={})=>new Promise(r=>{calls.set(++seq,r);ws.send(JSON.stringify({id:seq,method,params}))})
 const ev=async expression=>{
   const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
   if(r.result?.exceptionDetails)throw Error(JSON.stringify(r.result.exceptionDetails))
   return r.result.result.value
 }
 const req=async payload=>{
   const result=await ev('window.webkit.messageHandlers.seekDeck.postMessage('+JSON.stringify(payload)+').then(value=>({value}),error=>({error:String(error)}))')
   if(result.error)throw Error(result.error)
   return result.value
 }
 for(let i=0;i<50&&!await ev('!!window.webkit?.messageHandlers?.seekDeck');i++)await sleep(300)
 const initial=await req({op:'appUpdateLocalStatus'})
 assert.equal(initial.current,'0.2.1')
 const root='https://127.0.0.1:18443/dav/'+runName+'/'
 const recovery='一个跨端同步验证用的中文密码'
 const base={op:'chatSyncConnect',base:root,directory:'',user:'qa-device',password:'sample-dav-password',recovery}
 const first=await req(base);assert.equal(first.remote,false)
 const cfg=await req({op:'chatSyncConfig'})
 assert.equal(cfg.scope,first.scope);assert.equal(cfg.hasRecovery,true)
 assert(!JSON.stringify(cfg).includes(recovery))
 const marker=[...bodies.keys()].find(k=>k.includes('/lib-'))
 assert(marker);const bytes=bodies.get(marker), name=marker.split('/').at(-1)
 assert.equal(bytes.subarray(0,8).toString(),'SHC-PWD1')
 const key=pbkdf2Sync(recovery.normalize('NFC'),bytes.subarray(8,24),600000,32,'sha256')
 function open(target,name,offset){
  const dec=createDecipheriv('aes-256-gcm',key,target.subarray(offset,offset+12))
  dec.setAAD(Buffer.concat([Buffer.from(scopeRoot+':'+name),target.subarray(0,offset)]))
  dec.setAuthTag(target.subarray(-16))
  return Buffer.concat([dec.update(target.subarray(offset+12,-16)),dec.final()])
 }
 assert.equal(open(bytes,name,24).toString(),name)
 const plain=Buffer.from('synthetic event payload')
 const digest=createHmac('sha256',key).update('journal-event:').update(plain).digest('hex')
 const scope=first.scope, body=plain.toString('base64'), evt='evt-'+digest
 assert.equal(await req({op:'chatSyncJournalTag',scope,body}),digest)
 assert.equal((await req({op:'chatSyncPut',scope,name:evt,body})).code,201)
 assert.equal((await req({op:'chatSyncPut',scope,name:evt,body})).code,204)
 assert.equal((await req({op:'chatSyncGet',scope,name:evt})).body,body)
 assert.deepEqual(await req({op:'chatSyncJournalList',scope}),[evt])
 const [eventPath,eventBytes]=[...bodies.entries()].find(([k])=>k.endsWith(evt))
 assert.deepEqual(open(eventBytes,evt,0),plain)
 bodies.set(eventPath,Buffer.alloc(32))
 assert.deepEqual(await req({op:'chatSyncJournalList',scope}),[evt])
 assert.deepEqual(await req({op:'chatSyncGet',scope,name:evt}),{code:200,eventCorrupt:true})
 bodies.set(eventPath,eventBytes)
 const wrongMarker=Buffer.from(bytes);wrongMarker[wrongMarker.length-1]^=0x80
 bodies.set(marker,wrongMarker)
 await assert.rejects(req({op:'chatSyncJournalList',scope}),/dav-recovery-key/)
 bodies.set(marker,bytes)
 assert.equal((await req(base)).remote,true)
 assert.equal(await req({op:'chatSyncReveal',scope,field:'recovery'}),recovery)
 const bad='/dav/'+runName+'/occupied/'+scopeRoot+'/'
 collections.add(bad);bodies.set(bad+'unrelated.txt',Buffer.from('keep me'))
 await assert.rejects(req({...base,directory:'occupied',password:'',recovery:'',replacingScope:scope}),/dav-journal-nonempty/)
 assert.equal((await req({op:'chatSyncConfig'})).scope,scope)
 assert.equal(bodies.get(bad+'unrelated.txt').toString(),'keep me')
 const next=await req({...base,directory:'second',password:'',recovery:'',replacingScope:scope})
 assert.notEqual(next.scope,scope)
 assert.equal((await req({op:'chatSyncConfig'})).directory,'second')
 assert.equal(await req({op:'chatSyncReveal',scope:next.scope,field:'password'}),'sample-dav-password')
 const prefs=JSON.stringify({enabled:true,scope:next.scope,journal:true,show:true,interval:300})
 await ev("localStorage.setItem('chat-demo:locale','zh-CN');localStorage.setItem('deck-chat-sync-v1',"+JSON.stringify(prefs)+");true")
 await send('Page.enable');await send('Page.reload')
 const until=async str=>{for(let i=0;i<45;i++){try{if(await ev(str))return}catch{};await sleep(250)}throw Error('UI condition: '+str)}
 const click=label=>ev('(()=>{const s=[...document.querySelectorAll("button")].find(e=>[e.innerText.trim(),e.getAttribute("aria-label"),e.title].includes('+JSON.stringify(label)+')&&e.getClientRects().length);if(s)s.click();return !!s})()')
 await until('!!document.querySelector("textarea") && document.documentElement.lang === "zh-CN"')
 if(!await click('设置')){await click('打开边栏');await sleep(450);assert(await click('设置'))}
 await sleep(350);assert(await click('数据管理'))
 await until('!!document.querySelector("[data-dav-advanced]")')
 await ev('document.querySelector("[data-dav-advanced]").open=true;true')
 await until('!!document.querySelector("[data-dav-advanced] input[type=url]")')
 assert.equal(await ev('document.querySelector("[data-dav-advanced] input[type=url]").readOnly'),false)
 await ev('document.querySelector("[data-dav-advanced] section").scrollIntoView({block:"start"});true')
 mkdirSync(out,{recursive:true})
 await ev('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
 await sleep(750)
 assert(await ev('document.querySelector("[data-dav-advanced] input[type=url]").getBoundingClientRect().height>0'))
 writeFileSync(out+'/Android-'+formFactor+'-WebDAV.png',call('exec-out','screencap','-p'))
 // Build a library marker independently with the iOS wire format, then join it.
 const remoteFolder='/dav/'+runName+'/peer/'+scopeRoot+'/'
 const peerName='lib-'+randomBytes(16).toString('hex'), peerSalt=randomBytes(16), peerNonce=randomBytes(12)
 const peerHead=Buffer.concat([Buffer.from('SHC-PWD1'),peerSalt])
 const peerKey=pbkdf2Sync(recovery.normalize('NFC'),peerSalt,600000,32,'sha256')
 const cipher=createCipheriv('aes-256-gcm',peerKey,peerNonce)
 cipher.setAAD(Buffer.concat([Buffer.from(scopeRoot+':'+peerName),peerHead]))
 collections.add(remoteFolder)
 bodies.set(remoteFolder+peerName,Buffer.concat([peerHead,peerNonce,cipher.update(peerName),cipher.final(),cipher.getAuthTag()]))
 const peer=await req({...base,directory:'peer',replacingScope:next.scope,password:'',recovery:''})
 assert.equal(peer.remote,true)
 assert.deepEqual(await req({op:'chatSyncJournalList',scope:peer.scope}),[])
 console.log('PASS Android emulator: HTTPS WebDAV, iOS-format crypto, idempotent PUT, path switching, library join, masked credentials and actual Settings UI')
}finally{if(ws)ws.close();server.close()}
