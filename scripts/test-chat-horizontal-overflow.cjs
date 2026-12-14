const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {waitForChatDatabase}=require('./mock-chat-db.cjs')
const {launch,pageFor,origin}=require('./mock-hotfix-page.cjs')
const out=process.argv[4]
const cases=[
  {name:'Android-phone',ua:'Android Mobile',mobile:true,width:390,height:844,android:true,zoom:100,compact:true},
  {name:'Android-tablet',ua:'Android',mobile:false,width:834,height:1194,android:true,zoom:120,compact:false},
  {name:'iPhone',ua:'iPhone',mobile:true,width:390,height:844,zoom:120,compact:true},
  {name:'iPad',ua:'iPad',mobile:false,width:1024,height:768,zoom:100,compact:false},
]
const targetText='Readable text below the large formula.'
const makeAnswer=()=>{
  const math='$\\text{'+Array.from({length:25},(_,i)=>'Block '+i+' + ').join('')+'END}$'
  const row=Array.from({length:12},(_,i)=>'Column '+(i+1))
  const cells=Array.from({length:12},(_,i)=>'Sample '+(i+1))
  const table=[row,row.map(()=>':---'),cells].map(line=>'| '+line.join(' | ')+' |').join('\n')
  let text=['Key equation and summary','Short equation: $x^2 + y^2 = 1$ stays inline.',
    'The next formula can scroll within this line.',math,targetText,
    table,'$$\n'+Array.from({length:50},(_,i)=>'a_{'+i+'}').join('+')+'\n$$'].join('\n\n')
  return text+Array.from({length:14},(_,i)=>'\n\nOrdinary paragraph '+(i+1)+' continues below; vertical reading stays available.').join('')
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function swipe(client,x,y,dx,dy){
  await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
  for(let i=1;i<=12;i++){
    await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/12,y:y+dy*i/12}]})
    await wait(14)
  }
  await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await wait(260)
}

;(async()=>{
  if(out)fs.mkdirSync(out,{recursive:true})
  const browser=await launch()
  try{
    for(const cfg of cases){
      const page=await pageFor(browser,cfg)
      await page.addInitScript(cfg=>{
        localStorage.setItem('chat-demo:locale','zh-CN')
        localStorage.setItem('chat-demo:page-zoom',String(cfg.zoom))
        if(cfg.android){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=cfg.width}
      },cfg)
      await page.goto(origin)
      await waitForChatDatabase(page)
      await page.evaluate(async text=>{
        const db=await new Promise((resolve,reject)=>{
          const r=indexedDB.open('chat-demo');r.onupgradeneeded=()=>r.transaction.abort()
          r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
        })
        const tx=db.transaction(['sessions','sessionSummaries'],'readwrite')
        const now=Date.now()
        const summary={id:'overflow-fixture',title:'Layout demo',createdAt:now,updatedAt:now}
        tx.objectStore('sessionSummaries').put({...summary,fileIds:[]})
        tx.objectStore('sessions').put({...summary,rootMessageId:'q',messages:[
          {id:'q',role:'user',content:'Can you show the key equation and table?',files:[],createdAt:now,parentId:null,selectedChildId:'a'},
          {id:'a',role:'assistant',model:null,blocks:[{type:'text',text}],status:'done',prefix:false,createdAt:now,parentId:'q'},
        ]})
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject});db.close()
      },makeAnswer())
      await page.reload()
      await page.locator('[data-glass-tab=history]').click()
      await page.locator('[data-session-id=overflow-fixture]').click()
      const body=page.locator('.ds-assistant-message-main-content')
      const target=body.getByText(targetText,{exact:true})
      await target.waitFor()
      const wideMath=body.locator('.ds-markdown-inline-math').last()
      const table=body.locator('.markdown-table-wrapper').first()
      const block=body.locator('.ds-markdown-math.katex-display').first()
      await wideMath.waitFor()
      await body.evaluate(el=>{
        let node=el.parentElement
        while(node&&getComputedStyle(node).overflowY!=='auto')node=node.parentElement
        if(!node)throw new Error('Chat scroll container was not found')
        node.setAttribute('data-test-chat-scroll-owner','')
      })
      const scroller=page.locator('[data-test-chat-scroll-owner]')
      assert.equal(await page.locator('html').evaluate(el=>el.hasAttribute('data-compact-layout')),cfg.compact)
      const composer=page.locator('textarea:visible').first()
      const controlBounds=await composer.boundingBox()
      const geometry=async ()=>scroller.evaluate(el=>({
        left:el.scrollLeft,top:el.scrollTop,width:el.clientWidth,scrollWidth:el.scrollWidth,overflowX:getComputedStyle(el).overflowX,
      }))
      const atStart=await geometry()
      assert.equal(atStart.overflowX,'hidden')
      assert(atStart.scrollWidth<=atStart.width+1,'wide inline math may not create an outer horizontal viewport')
      for(const inner of [wideMath,table,block]){
        assert(await inner.evaluate(el=>el.scrollWidth>el.clientWidth),'wide block is scrollable inside its own container')
      }
      const session=await page.context().newCDPSession(page)
      await target.scrollIntoViewIfNeeded()
      const measureBody=()=>target.evaluate(el=>el.getBoundingClientRect().left)
      const textX=await measureBody()
      const textBox=await target.boundingBox()
      const x=Math.min(Math.floor(textBox.x+textBox.width*0.74),cfg.width-45)
      const y=Math.floor(textBox.y+textBox.height/2)
      await swipe(session,x,y,-Math.min(Math.floor(textBox.width*0.6),x-18),0)
      assert.equal((await geometry()).left,0)
      assert.equal(await measureBody(),textX)
      assert.equal((await composer.boundingBox()).x,controlBounds.x)

      for(const [label,inner] of [['formula',wideMath],['table',table]]){
        await inner.scrollIntoViewIfNeeded()
        const bbox=await inner.boundingBox()
        const fromX=Math.min(Math.floor(bbox.x+bbox.width*0.75),cfg.width-40)
        const fromY=Math.floor(bbox.y+Math.min(bbox.height*0.5,28))
        await swipe(session,fromX,fromY,-Math.min(Math.floor(bbox.width*0.59),fromX-18),0)
        assert(await inner.evaluate(el=>el.scrollLeft)>20,label+' must remain swipeable')
        assert.equal((await geometry()).left,0,label+' may not move the outer list')
      }
      await target.scrollIntoViewIfNeeded()
      const listBox=await scroller.boundingBox()
      const startY=Math.floor(listBox.y+listBox.height*0.72)
      const scrollTop=(await geometry()).top
      await swipe(session,Math.trunc(cfg.width*0.5),startY,0,-Math.trunc(listBox.height*0.4))
      assert((await geometry()).top>scrollTop+20,'vertical swipe must keep moving the history')
      assert.equal((await geometry()).left,0)
      // Body gestures must never open the branch UI. Explicit access is unchanged.
      assert.equal(await page.locator('[data-layout-pane=right]').count(),0)
      await page.locator('[data-glass-tab=tree]').click()
      await page.locator('[data-layout-pane=right]').waitFor()
      await page.locator('[data-glass-tab=chat]').click()
      await target.waitFor()
      if(out){
        await scroller.evaluate(el=>{el.scrollTop=0})
        for(const inner of [wideMath,table])await inner.evaluate(el=>{el.scrollLeft=0})
        await page.screenshot({path:path.join(out,cfg.name+'-Chat-Overflow-Hotfix.png')})
      }
      await page.close()
      console.log('PASS scrolling: '+cfg.name+' at '+cfg.zoom+'%, no page-wide pan, inner formula/table and vertical gestures')
    }
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
