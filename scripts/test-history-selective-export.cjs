const {waitForChatDatabase}=require('./mock-chat-db.cjs')
const {chromium,webkit}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')
const [dist,chrome,shots]=process.argv.slice(2)
const root=path.resolve(dist)
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png'}
const server=http.createServer((req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost')
    const f=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname))
    if(!f.startsWith(root+path.sep)||!fs.statSync(f).isFile())return res.writeHead(404).end()
    res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream')
    fs.createReadStream(f).pipe(res)
  }catch{return res.writeHead(404).end()}
})
// The existing DeepSeek writer stores data without compression. Use central
// directory sizes (local headers can have streaming data descriptors).
function readZip(buffer){
  const end=buffer.length-22
  assert.equal(buffer.readUInt32LE(end),0x06054b50)
  let at=buffer.readUInt32LE(end+16)
  const entries=new Map()
  for(let i=0;i<buffer.readUInt16LE(end+10);i++){
    assert.equal(buffer.readUInt32LE(at),0x02014b50)
    assert.equal(buffer.readUInt16LE(at+10),0)
    const size=buffer.readUInt32LE(at+24)
    const nameLength=buffer.readUInt16LE(at+28)
    const name=buffer.toString('utf8',at+46,at+46+nameLength)
    const offset=buffer.readUInt32LE(at+42)
    const body=offset+30+buffer.readUInt16LE(offset+26)+buffer.readUInt16LE(offset+28)
    assert.equal(buffer.readUInt32LE(offset),0x04034b50)
    entries.set(name,buffer.subarray(body,body+size))
    at+=46+nameLength+buffer.readUInt16LE(at+30)+buffer.readUInt16LE(at+32)
  }
  return entries
}
const seed=async withAttachment=>{
  const db=await new Promise((yes,no)=>{const r=indexedDB.open('chat-demo');r.onsuccess=()=>yes(r.result);r.onerror=no;r.onupgradeneeded=()=>r.transaction.abort()})
  const tx=db.transaction(['sessions','sessionSummaries','files'],'readwrite')
  for(const [i,id,title,parent] of [[0,'root','示例主会话'],[1,'child','示例子会话','root'],[2,'outside','不应导出']]){
    const time=Date.now()-i
    const details={id,title,createdAt:time,updatedAt:time,...(parent&&{branch:{parentSessionId:parent,fromMessageId:'root-q',inheritedCount:1}})}
    const image=withAttachment&&id!=='root'
    const fileId=id+'-pic'
    const bytes=new Uint8Array(300_000)
    bytes.set([137,80,78,71,13,10,26,10])
    bytes[299999]=i+1
    const files=image?[{id:fileId,serverId:null,name:'example.png',size:bytes.length,isImage:true,mimeType:'image/png'}]:[]
    if(image)tx.objectStore('files').put({id:fileId,blob:new Blob([bytes],{type:'image/png'})})
    tx.objectStore('sessionSummaries').put({...details,fileIds:files.map(f=>f.id)})
    const renderId='render_'+'c'.repeat(32)
    const artifact=id==='child' ? {artifactTools:true,renderRevisions:[{id:renderId,revision:1,kind:'html',
      source:'<!doctype html><main>Archive render specimen</main>',title:'归档网页'}],deliveryRefs:[{kind:'render',id:renderId}]} : {}
    tx.objectStore('sessions').put({...details,rootMessageId:id+'-q',messages:[
      {id:id+'-q',role:'user',content:title,parentId:null,selectedChildId:id+'-a',createdAt:time,files},
      {id:id+'-a',role:'assistant',model:'deepseek-flash',status:'done',prefix:false,parentId:id+'-q',createdAt:time,blocks:[{type:'text',text:'示例回复'}],...artifact}
    ]})
  }
  await new Promise((yes,no)=>{tx.oncomplete=yes;tx.onerror=no})
  db.close()
}
function verify(buffer,ids,withAttachment){
  const all=readZip(buffer)
  const json=n=>JSON.parse(all.get(n).toString('utf8'))
  assert.equal(json('manifest.json').export_format_version,3)
  assert.deepEqual(json('chat_session_index.json').map(x=>x.id).sort(),ids)
  assert.deepEqual([...all.keys()].filter(x=>x.endsWith('.json')&&x.startsWith('chat_sessions/')).sort(),
    ids.map(x=>'chat_sessions/'+x+'.json'))
  assert.equal(all.has('user.json'),false)
  assert.equal([...all.keys()].some(x=>x.includes('outside')),false)
  const file=all.get('chat_sessions/child_files/child-pic_example.png')
  if(withAttachment){
    assert.equal(file.length,300_000)
    assert.equal(file[299999],2)
  }else assert.equal(file,undefined)
  const child=json('chat_sessions/child.json')
  assert.equal(child.shuheng_branch.parentSessionId,'root')
  const exported=child.messages.find(m=>m.role==='ASSISTANT')
  assert.equal(exported.shuheng_artifact_tools,true)
  assert.equal(exported.shuheng_render_revisions[0].source,'<!doctype html><main>Archive render specimen</main>')
  assert.deepEqual(exported.shuheng_delivery_refs,[{kind:'render',id:'render_'+'c'.repeat(32)}])
}
;(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const useWebKit=process.env.HISTORY_ZIP_WEBKIT==='1'
  const browser=useWebKit?await webkit.launch({headless:true}):await chromium.launch({executablePath:chrome,headless:true})
  try{
    for(const device of [{name:'iPhone',w:390,h:844},{name:'iPad',w:1024,h:768},{name:'Android',w:360,h:800}]){
      const android=device.name==='Android'
      const page=await browser.newPage({ viewport:{width:device.w,height:device.h},hasTouch:true,locale:'zh-CN',isMobile:device.name!=='iPad' })
      const errors=[]
      page.on('pageerror',e=>errors.push(String(e)))
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      await page.addInitScript(android=>{
        if(android){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=360}
        localStorage.setItem('chat-demo:locale','zh-CN')
        let pending=null
        window.historyZipDownloads=[]
        window.webkit={messageHandlers:{seekDeck:{postMessage:async q=>{
          if(q.op==='status')return{ready:true,mode:'custom',format:'completions',model:'fixture',epoch:'test'}
          if(q.op==='historyZipStage'){
            if(pending)throw Error('parallel stage')
            pending={name:q.name,size:q.size,offset:0,parts:[]}
            return 'fixture-handle'
          }
          if(q.op==='historyZipAppend'){
            const bytes=atob(q.data)
            if(!pending||q.handle!=='fixture-handle'||q.offset!==pending.offset||bytes.length>256*1024)throw Error('broken stage offsets')
            pending.offset+=bytes.length
            pending.parts.push(q.data)
            return true
          }
          if(q.op==='historyZipSave'){
            if(pending.offset!==pending.size)throw Error('truncated ZIP')
            window.historyZipDownloads.push(pending)
            pending=null
            if(window.cancelNextExport){window.cancelNextExport=false;return 'cancelled'}
            return true
          }
          if(q.op==='historyZipCancel'){pending=null;return true}
          return {status:'denied'}
        }}}}
      },android)
      await page.goto(origin)
      await waitForChatDatabase(page)
      await page.evaluate(seed,!useWebKit)
      await page.reload()
      await page.locator('[data-glass-tab=history]').click()
      await page.locator('[data-session-id="child"]').waitFor()
      const get=async action=>{
        if(android){
          const count=await page.evaluate(()=>window.historyZipDownloads.length)
          await action()
          await page.waitForFunction(n=>window.historyZipDownloads.length===n+1,count)
          const info=await page.evaluate(()=>window.historyZipDownloads.at(-1))
          assert(info.parts.length >= (useWebKit?1:2))
          return {name:info.name,buffer:Buffer.concat(info.parts.map(x=>Buffer.from(x,'base64')))}
        }
        const [download]=await Promise.all([page.waitForEvent('download'),action()])
        return {name:download.suggestedFilename(),buffer:fs.readFileSync(await download.path())}
      }
      const one=async()=>{
        await page.locator('[data-session-id="child"]').getByRole('button',{name:'更多',exact:true}).click()
        const item=page.getByRole('menuitem',{name:'导出 DeepSeek ZIP'})
        if(shots){fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,device.name+'-single.png')})}
        await item.click()
      }
      const solo=await get(one)
      assert.match(solo.name,/-chat[.]zip$/)
      verify(solo.buffer,['child'],!useWebKit)
      await page.getByRole('button',{name:'选择对话',exact:true}).click()
      const button=page.getByRole('button',{name:'导出所选对话为 DeepSeek ZIP'})
      assert.equal(await button.isDisabled(),true)
      await page.getByRole('checkbox',{name:'示例主会话'}).check()
      await page.getByRole('checkbox',{name:'示例子会话'}).check()
      if(shots)await page.screenshot({path:path.join(shots,device.name+'-selected.png')})
      if(android){
        await page.evaluate(()=>window.cancelNextExport=true)
        await get(()=>button.click())
        assert.equal(await page.getByRole('checkbox',{checked:true}).count(),2)
      }
      const multi=await get(()=>button.click())
      assert.match(multi.name,/-selected[.]zip$/)
      verify(multi.buffer,['child','root'],!useWebKit)
      assert.equal(await page.getByRole('checkbox',{checked:true}).count(),2)
      assert.equal(await page.locator('[data-session-id=outside]').count(),1)
      // Re-import the branch-only archive through the original settings UI.
      await page.locator('[data-glass-tab=settings]').click()
      await page.locator('[data-section=data]').click()
      await page.locator('input[type=file][accept^=".zip"]').setInputFiles({name:solo.name,mimeType:'application/zip',buffer:solo.buffer})
      await page.getByRole('button',{name:'确认导入',exact:true}).click()
      await page.getByText('已导入 1 个对话',{exact:true}).waitFor({state:'attached'})
      await page.locator('[data-glass-tab=history]').click()
      await page.locator('[data-session-id=child]').waitFor()
      assert.equal(await page.locator('[data-session-id=root], [data-session-id=outside]').count(),0)
      await page.locator('[data-session-id=child]').click()
      await page.getByTestId('code-artifact').getByText('归档网页',{exact:true}).waitFor()
      assert.deepEqual(errors,[])
      console.log('PASS',device.name,'single/batch export excludes unselected chats and assets, keeps selection, and imports branch-only ZIP')
      await page.close()
    }
  }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1})
