const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [root, executablePath, out] = process.argv.slice(2)
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2' }
const server = http.createServer((req,res) => {
  try {
    const url = new URL(req.url,'http://localhost')
    const p = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)))
    if (!p.startsWith(path.resolve(root)+path.sep) || !fs.statSync(p).isFile()) return res.writeHead(404).end()
    res.writeHead(200, {'Content-Type': mime[path.extname(p)] || 'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  } catch { res.writeHead(404).end() }
})
const devices = [
  {label:'iPhone', viewport:{width:390,height:844},phone:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)'},
  {label:'Android', viewport:{width:412,height:915},phone:true,android:true,userAgent:'Mozilla/5.0 (Linux; Android 15; Pixel 8)'},
  {label:'iPad', viewport:{width:1024,height:768},phone:false,userAgent:'Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X)'},
]
;(async() => {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    for (const {label,phone,android,...options} of devices) {
      const page=await browser.newPage({...options,locale:'zh-CN',isMobile:true,hasTouch:true})
      const errors=[]
      const themeDemo=process.env.BILLING_THEME_ONLY==='1'
      page.on('pageerror',error=>errors.push(String(error)))
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
      await page.addInitScript(({android, themeDemo}) => {
        if(android){window.seekDeckAndroid=true;window.seekDeckAndroidSmallestWidth=412}
        window.billingOps=[]
        window.billingRetryable=true
        localStorage.setItem('shuheng:billing-title-assistance-v1',JSON.stringify([
          ...['bearer:SecretABC123','bearer/SecretOtherABC','key:SecretThirdABC','hidden.example','apikey:SecretFourthABC'].map(modelLabel=>(
            {day:'2026-12-11',modelLabel,throughMagpie:false,currencies:{USD:{min:0.002,max:0.002}},partial:false}
          )),
        ]))
        window.webkit={messageHandlers:{seekDeck:{postMessage:async msg=>{
          window.billingOps.push(msg)
          if(msg.op==='modelConnections') return {
            connections:[{id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'completions',hasKey:false},{id:'magpie',kind:'magpie',label:'Magpie',base:'https://gateway.example/v1',format:'completions',hasKey:true}],
            legacy:{connectionId:'magpie',modelId:'magpie/primary'},
          }
          if(msg.op==='status')return{ready:true,officialKeyReady:false,registry:true,epoch:'mock',mode:'custom',model:'magpie/primary',format:'completions'}
          if(msg.op==='location')return{status:'denied'}
          if(msg.op==='magpieBillingRead'){
            const quotas=[{label:'day',unit:'USD',limit:15,remaining:10,usedPercent:33,resetAt:Date.parse('2026-12-13T00:00:00Z')}]
            if(window.holdBilling){
              const reason=await new Promise(resolve=>{window.releaseBilling=resolve})
              if(reason)return {status:'unavailable',reason,rows:[],quotas:[],hasMore:false}
            }
            if(window.noLedger)return {status:'unavailable',reason:'no-ledger',rows:[],quotas:[],hasMore:false}
            if(window.unknownScope)return {status:'unavailable',reason:'unscoped',rows:[],quotas:[],hasMore:false}
            if(themeDemo) {
              const catalog=['codex/gpt-6-luna','deepseek/deepseek-v4-flash','anthropic/claude-sonnet','qwen/qwen-plus']
              const parts=[[0,1],[0,3],[1,2],[0,1,2],[1,3],[0,1,2,3],[0,2,3]]
              const volumes=[[3900,1500],[7100,1750],[4700,2100],[5600,1200,2600],[3300,1000],[7800,2100,3100,1250],[4200,2300,1400]]
              const all=parts.flatMap((items,i)=>items.map((m,j)=>{
                const n=volumes[i][j];return {model:catalog[m],day:'2026-12-'+String(i+7).padStart(2,'0'),
                  input:Math.floor(n*.52),output:Math.floor(n*.36),cacheRead:Math.floor(n*.12),cacheWrite:0,
                  costUsd:Math.round(n*(1+m*.2))/100000,status:200}
              })).reverse()
              const [a='',b='9999-12-31']=msg.period.includes('..')?msg.period.split('..'):[]
              const rows=all.filter(r=>r.day>=a&&r.day<=b)
              return {status:'available',rows,quotas,hasMore:false,total:rows.length}
            }
            if(window.mixed) return {status:'available',rows:[
              {model:'a',day:'2026-12-12',input:100,output:20,cacheRead:0,cacheWrite:0,costUsd:1.5,status:200},
              {model:'a',day:'2026-12-12',input:100,cacheRead:0,cacheWrite:0,status:200},
              {model:'b',day:'2026-12-11',input:0,output:0,cacheRead:0,cacheWrite:0,costUsd:0,status:200},
            ],quotas,hasMore:false,total:3}
            if(window.emptyHistory) return {status:'available',rows:[],quotas,hasMore:false};
            if(window.summaryOnly) return {status:'available',rows:[],quotas,hasMore:false,
              summary:{calls:9,input:12,output:3,cacheRead:5,cacheWrite:0,costUsd:0.012,
                ...(window.pricingCoverage==='missing'?{}:{unpriced:window.pricingCoverage==='all-missing'?9:2})}};
            if(msg.period==='2026-10-01..2026-11-30') return {status:'available',rows:[
              {model:'qwen/astral',day:'2026-10-01',input:120,output:31,cacheRead:10,cacheWrite:0,costUsd:0.015,status:200},
              {model:'deepseek/deepseek-flash',day:'2026-11-30',input:250,output:100,cacheRead:0,cacheWrite:0,costUsd:0.004,status:200},
            ],quotas,hasMore:false,total:2}
            if(msg.period==='2026-09-01..2026-09-30') return {status:'available',rows:[],quotas,hasMore:false,total:0}
            if(msg.period!=='all') return {status:'unavailable',reason:'unscoped',rows:[],quotas,hasMore:false}
            if(window.overviewFail) return {status:'unavailable',reason:'transient',rows:[],quotas:[],hasMore:false}
            if(window.billingRetryable===false)return {status:'unavailable',reason:'forbidden',rows:[],quotas:[],hasMore:false}
            if(window.rotation) {
              const row=(i)=>({model:'rotating-model',day:'2026-12-11',input:1,output:1,cacheRead:0,cacheWrite:0,costUsd:i===24?5:1,status:200})
              // A head insert and tail delete leave total=26, but duplicate the
              // boundary record if an unsafe legacy offset is queried.
              if(msg.offset===25) return {status:'available',rows:[row(24)],quotas,hasMore:false,total:26}
              return {status:'available',rows:Array.from({length:window.rotation==='legacy'?25:26},(_,i)=>row(i)),
                quotas,hasMore:window.rotation==='legacy',nextOffset:25,total:26}
            }
            return {status:'available',rows:[
              {model:'qwen/astral',day:'2026-12-11',input:100,output:50,cacheRead:25,costUsd:0.0025,status:200,headers:'leaked-headers'},
              {model:'deepseek/deepseek-flash',day:'2026-12-10',input:250,output:100,cacheRead:0,cacheWrite:3,costUsd:0.0035,status:200},
              {model:'hidden.example/SECRET',day:'2026-12-10',status:499,input:25,output:5,cacheRead:10,cacheWrite:0,costUsd:0},
              {model:'must-not-render',day:'2026-02-31',input:999999},
              ...(window.billingHistory?[{model:'oldest-model',day:'2026-08-01',input:8,output:5,cacheRead:0,cacheWrite:0,costUsd:0.01,status:200}]:[]),
            ],quotas,hasMore:false,total:window.billingHistory?5:4}
          }
          return true
        }}}}
      }, {android:Boolean(android), themeDemo})
      if(themeDemo)await page.emulateMedia({colorScheme:label==='Android'?'dark':'light'})
      await page.goto(origin)
      const open = async () => {
        await page.locator('[data-glass-tab=settings]').click()
        await page.getByRole(phone?'button':'tab',{name:'账单',exact:true}).click()
        return page.locator('[data-billing-settings]')
      }
      if(themeDemo)await page.evaluate(()=>{
        window.holdBilling=true
        window.frames=[]
        new MutationObserver(()=>{
          const el=document.querySelector('.bill-sticker[data-state=loading] img:not([hidden])')
          if(el&&window.frames.at(-1)?.url!==el.src)window.frames.push({url:el.src,at:performance.now()})
        }).observe(document.documentElement,{attributes:true,attributeFilter:['hidden'],subtree:true,childList:true})
      })
      const ui = await open()
      page.setDefaultTimeout(8000)
      if(themeDemo){
        if(out) fs.mkdirSync(out,{recursive:true})
        const scheme=label==='Android'?'dark':'light'
        const shot=async(name)=>{if(out)await page.screenshot({path:path.join(out,label+'-'+name+'.png')})}
        const otherThemeShot=async(name,locator)=>{
          if(!out)return
          const active=await locator.evaluate(el=>getComputedStyle(el).colorScheme)
          const other=active==='dark'?'light':'dark'
          for(const target of [other,active]){
            await page.emulateMedia({colorScheme:target})
            await page.waitForFunction(([el,target])=>getComputedStyle(el).colorScheme===target,[await locator.elementHandle(),target])
            await page.waitForTimeout(280)
            if(target===other) await shot(name+'-'+other)
          }
        }
        assert.equal(await ui.evaluate(el=>getComputedStyle(el).colorScheme),scheme)
        assert.equal(await ui.locator('input[type=date]').count(),0)
        const report=ui
        const stack=report.locator('.bill-stack')
        const month=report.locator('.bill-filter-trigger')
        const loading=ui.locator('.bill-sticker[data-state=loading]')
        const vip=ui.locator('.bill-sticker[data-state=vip]')
        const release=reason=>page.evaluate(reason=>{
          const done=window.releaseBilling
          delete window.releaseBilling
          done(reason)
        },reason)
        const ready=()=>page.waitForFunction(()=>!!window.releaseBilling)
        const waitArtwork=()=>page.waitForFunction(()=>[...document.querySelectorAll('.bill-sticker img')].length>0&&
          [...document.querySelectorAll('.bill-sticker img')].every(img=>img.complete&&img.naturalWidth>0&&new URL(img.src).origin===location.origin))
        await ready()
        await loading.waitFor()
        await waitArtwork()
        await page.getByText(/通过选中的 Magpie 网关联网搜索/).waitFor({state:'hidden'})
        assert.equal(await ui.locator('.bill-kpis,.bill-assistance').count(),0)
        await shot('Loading')
        const at=await page.evaluate(()=>window.frames.length)
        await page.waitForFunction(n=>window.frames.length>=n+1,at)
        await shot('Loading-next')
        const changes=await page.evaluate(()=>window.frames)
        assert.ok(changes[0].url.endsWith('/resume-1.png')&&changes[1].url.endsWith('/resume-2.png'))
        assert.ok(changes[1].at-changes[0].at>800&&changes[1].at-changes[0].at<1750,JSON.stringify(changes))
        await page.emulateMedia({reducedMotion:'reduce'})
        await page.waitForTimeout(100)
        const frameCount=await page.evaluate(()=>window.frames.length)
        await otherThemeShot('Loading',loading)
        await page.waitForTimeout(1050)
        assert.equal(await page.evaluate(()=>window.frames.length),frameCount)
        await page.evaluate(()=>{window.holdBilling=false})
        await release()
        await stack.waitFor()
        assert.equal(await loading.count(),0)
        await page.emulateMedia({reducedMotion:'no-preference'})
        const reveal=async locator=>{
          await locator.evaluate(el=>el.scrollIntoView({block:'start'}))
          await page.waitForTimeout(300)
        }
        await page.getByText(/通过选中的 Magpie 网关联网搜索/).waitFor({state:'hidden'})
        await reveal(ui)
        const checkHeader=async()=>{
          const title=await report.locator('.bill-analytics h2').boundingBox()
          const controls=await report.locator('.bill-chart-style').boundingBox()
          assert.ok(title.x+title.width<=controls.x+1||title.y+title.height<=controls.y+1)
        }
        await checkHeader()
        await shot('Ledger-home')
        assert.equal(await ui.locator('dialog,.bill-primary').count(),0)
        const widths=await ui.evaluate(el=>[el,el.parentElement].map(node=>node.scrollWidth-node.clientWidth))
        assert.ok(widths.every(x=>x<=1),JSON.stringify(widths))
        assert.equal(await stack.locator('.bill-stack-axis button').count(),7)
        assert.ok(await stack.locator('.bill-stack-segment').count()>10)
        assert.equal(await stack.locator('.bill-axis-plot span:not(.bill-axis-width)').count(),3)
        await reveal(report.locator('.bill-analytics'))
        await shot('Ledger-stacks')
        await stack.locator('.bill-stack-axis button').nth(5).click()
        await reveal(report.locator('.bill-analytics'))
        const legend=stack.locator('.bill-stack-legend')
        const aligned=async()=>assert.ok(await legend.locator('button').evaluateAll(nodes=>nodes.length===4&&nodes.every(el=>{
          const [name,n]=[el.querySelector('span'),el.querySelector('b')]
          const a=name.getBoundingClientRect(),b=n.getBoundingClientRect()
          return a.right+8<=b.left&&Math.abs(a.y-b.y)<2&&name.scrollWidth<=name.clientWidth+1&&n.scrollWidth<=n.clientWidth+1
        })))
        await aligned()
        await shot('Single-line')
        await otherThemeShot('Single-line',ui)
        await stack.locator('.bill-dismiss').click()
        const before=await ui.locator('.bill-kpis strong').allTextContents()
        await stack.getByRole('button',{name:'逐笔',exact:true}).click()
        assert.equal(await stack.locator('[data-track]').count(),18)
        await reveal(report.locator('.bill-analytics'))
        await shot('Ledger-tracks')
        await stack.locator('[data-track]').nth(2).click()
        await report.locator('.bill-segment-detail').waitFor()
        await reveal(report.locator('.bill-analytics'))
        await shot('Ledger-detail')
        for(const [name,n] of [['周',1],['月',1],['日',7]]) {
          await stack.getByRole('button',{name,exact:true}).click()
          assert.equal(await stack.locator('.bill-stack-axis button').count(),n)
          assert.deepEqual(await ui.locator('.bill-kpis strong').allTextContents(),before)
          assert.equal(await stack.locator('.bill-strip i').count(),4)
        }
        assert.equal(await page.evaluate(()=>window.billingOps.filter(m=>m.op==='magpieBillingRead').length),1)
        await reveal(ui)
        const anchorPositions=()=>ui.evaluate(el=>[
          el.querySelector('.bill-hero').getBoundingClientRect().y,el.parentElement.scrollHeight,
          el.querySelector('.bill-filter-trigger').getBoundingClientRect().x,
        ])
        const beforeCalendar=await anchorPositions()
        await month.click()
        const calendar=page.locator('dialog.bill-popover')
        await calendar.waitFor()
        assert.deepEqual(await anchorPositions(),beforeCalendar)
        assert.equal(await calendar.evaluate(el=>getComputedStyle(el).colorScheme),scheme)
        const bounds=await calendar.boundingBox()
        assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=options.viewport.width&&bounds.y+bounds.height<=options.viewport.height)
        await shot('Floating-calendar')
        await otherThemeShot('Floating-calendar',calendar)
        if(android)await page.evaluate(()=>document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true})))
        else await page.keyboard.press('Escape')
        await calendar.waitFor({state:'hidden'})
        await month.click()
        await page.mouse.click(2,2)
        await calendar.waitFor({state:'hidden'})
        await month.click()
        assert.equal(await month.getAttribute('aria-expanded'),'true')
        const monthTitle=calendar.locator('.bill-date-month strong')
        const initial=await monthTitle.innerText()
        await calendar.getByRole('button',{name:'上个月'}).click()
        assert.notEqual(await monthTitle.innerText(),initial)
        await calendar.getByRole('button',{name:'下个月'}).click()
        assert.equal(await monthTitle.innerText(),initial)
        if(initial.includes('2026')&&initial.includes('12')){
          await calendar.getByRole('button',{name:/2026年12月6日/}).focus()
          await page.keyboard.press('ArrowRight')
          assert.equal(await page.evaluate(()=>document.activeElement.dataset.date),'2026-12-07')
          await page.keyboard.press('Enter')
          await calendar.getByRole('button',{name:/2026年12月12日/}).click()
        }else{
          await calendar.getByLabel('开始日期',{exact:true}).fill('2026-12-07')
          await calendar.getByLabel('结束日期',{exact:true}).fill('2026-12-12')
        }
        if(label==='iPhone')await shot('Ledger-light-calendar')
        await calendar.getByRole('button',{name:'应用筛选',exact:true}).click()
        await report.locator('.bill-filter-trigger').getByText('2026-12-07 → 2026-12-12').waitFor()
        assert.equal(await stack.locator('.bill-stack-axis button').count(),6)
        assert.equal(await month.getAttribute('aria-expanded'),'false')
        const line=report.locator('.bill-trend')
        assert.equal(await line.locator('polyline').count(),1)
        assert.equal(await line.locator('.bill-axis-plot span:not(.bill-axis-width)').count(),3)
        await line.getByRole('button',{name:/日期 2026-12-10/}).click()
        assert.equal(await line.locator('.bill-chart-guide').count(),1)
        await page.emulateMedia({colorScheme:scheme==='dark'?'light':'dark'})
        await page.waitForFunction(scheme=>getComputedStyle(document.querySelector('[data-billing-settings]')).colorScheme===scheme,scheme==='dark'?'light':'dark')
        assert.equal(await line.locator('.bill-chart-guide').count(),1)
        await ui.evaluate(el=>{
          el.querySelector('.bill-analytics h2').textContent='Usage breakdown'
          document.documentElement.style.fontSize='21px'
        })
        await checkHeader()
        await page.evaluate(()=>{document.documentElement.style.fontSize='';window.noLedger=true})
        await ui.locator('.bill-refresh').click()
        await ui.locator('.bill-note[role=status]').filter({hasText:/\S/}).waitFor()
        await month.click()
        await calendar.getByRole('button',{name:'全部日期',exact:true}).click()
        await ui.getByText('此账号没有账单',{exact:true}).waitFor()
        assert.equal(await ui.locator('.bill-kpis,.bill-date-control,.bill-records,.bill-assistance').count(),0)
        await shot('No-ledger')
        await page.evaluate(()=>{window.noLedger=false;window.unknownScope=true})
        await ui.locator('.bill-refresh').click()
        await ui.getByText(/无法确认账单仅属于当前密钥/).waitFor()
        assert.equal(await vip.count(),0)
        await page.evaluate(()=>{window.holdBilling=true;window.unknownScope=false})
        const refresh=ui.locator('.bill-refresh')
        await refresh.click()
        await ready()
        await loading.waitFor()
        await release('unrestricted')
        await vip.getByText('你是尊贵的VIP无限制用户！不需要账单！',{exact:true}).waitFor()
        await waitArtwork()
        assert.equal(await ui.locator('.bill-kpis,.bill-date-control,.bill-records,.bill-assistance').count(),0)
        assert.equal(await loading.count(),0)
        await shot('VIP')
        await otherThemeShot('VIP',vip)
        for(const reason of ['transient','forbidden','no-key','unscoped']){
          await refresh.click()
          await ready()
          await loading.waitFor()
          assert.equal(await vip.count(),0)
          await release(reason)
          await ui.locator('.bill-note[role=status]').filter({hasText:/\S/}).waitFor()
          assert.equal(await loading.count()+await vip.count(),0)
        }
        await refresh.click()
        await ready()
        await page.evaluate(()=>{
          window.resolveOld=window.releaseBilling
          delete window.releaseBilling
          window.seekDeckReceive({type:'status',status:{
            ready:true,officialKeyReady:false,registry:true,epoch:'mock-current',mode:'custom',model:'magpie/primary',format:'completions',
          }})
        })
        await ready()
        await page.evaluate(()=>window.resolveOld('unrestricted'))
        await release('forbidden')
        await ui.getByText(/当前 Magpie 密钥无权读取/).waitFor()
        assert.equal(await vip.count(),0)
        await refresh.click()
        await ready()
        await loading.waitFor()
        await page.locator('[data-glass-tab=chat]').click()
        await loading.waitFor({state:'detached'})
        await release('unrestricted')
        assert.equal(await vip.count(),0)
        assert.deepEqual(errors,[])
        console.log('PASS billing appearance, calendar and both interactive charts: '+label)
        await page.close()
        continue
      }
      const summaryCost = ui.locator('.bill-kpis strong').first().filter({hasText:/^(?:US)?\$0\.006$/})
      await summaryCost.waitFor()
      assert.equal(await ui.locator('dialog,.bill-primary').count(),0)
      assert.match(await ui.innerText(),/部分记录，未覆盖整个时段/)
      const report=ui
      if(out) fs.mkdirSync(out,{recursive:true})
      if(process.env.BILLING_HISTORY_ONLY==='1'){
        const historyReport=ui
        assert.equal(await ui.getByRole('button',{name:/最近 7 天|最近 30 天|^今天$/}).count(),0)
        assert.deepEqual(await page.evaluate(()=>window.billingOps.filter(m=>m.op==='magpieBillingRead').map(m=>[m.period,m.offset||0])),[['all',0]])
        await page.evaluate(()=>{window.rotation='legacy';window.billingOps=[]})
        await ui.getByRole('button',{name:'刷新',exact:true}).click()
        await ui.locator('.bill-kpis strong').first().filter({hasText:/^(?:US)?\$29$/}).waitFor()
        assert.match(await ui.innerText(),/部分记录|仅含已读取/)
        assert.deepEqual(await page.evaluate(()=>window.billingOps.filter(m=>m.op==='magpieBillingRead').map(m=>m.offset||0)),[0])
        await page.evaluate(()=>{window.rotation='bounded';window.billingOps=[]})
        await ui.getByRole('button',{name:'刷新',exact:true}).click()
        await ui.locator('.bill-kpis strong').first().filter({hasText:/^(?:US)?\$30$/}).waitFor()
        assert.doesNotMatch(await ui.innerText(),/部分记录|仅含已读取/)
        await ui.locator('.bill-stack').getByRole('button',{name:'逐笔',exact:true}).click()
        assert.equal(await ui.locator('[data-track]').count(),24)
        await ui.locator('.bill-stack .bill-pager').getByRole('button',{name:'下一页'}).click()
        assert.equal(await ui.locator('[data-track]').count(),2)
        assert.equal(await ui.locator('.bill-kpis strong').nth(2).innerText(),'26')
        assert.deepEqual(await page.evaluate(()=>window.billingOps.filter(m=>m.op==='magpieBillingRead').map(m=>m.offset||0)),[0])
        await page.evaluate(()=>{window.rotation=null})
        await page.evaluate(()=>{window.billingHistory=true})
        await ui.getByRole('button',{name:'刷新',exact:true}).click()
        await ui.locator('.bill-kpis strong').first().filter({hasText:/^(?:US)?\$0\.016$/}).waitFor()
        await historyReport.locator('.bill-records > summary').click()
        await historyReport.locator('.bill-records').getByText('oldest-model',{exact:true}).waitFor({state:'attached'})
        assert.equal(await historyReport.locator('.bill-kpis strong').nth(2).innerText(),'4')
        if(out)await page.screenshot({path:path.join(out,label+'-Billing-All.png')})
        const openDates=async(container)=>container.getByRole('button',{name:'时间范围',exact:true}).click()
        const dates=async(container,from,to)=>{
          await openDates(container)
          await page.getByLabel('开始日期',{exact:true}).fill(from)
          await page.getByLabel('结束日期',{exact:true}).fill(to)
          await page.getByRole('button',{name:'应用筛选',exact:true}).click()
        }
        await dates(historyReport,'2026-10-01','2026-11-30')
        await historyReport.locator('.bill-filter-trigger').getByText('2026-10-01 → 2026-11-30').waitFor()
        assert.match(await historyReport.locator('.bill-kpis strong').first().innerText(),/\$0\.019/)
        assert.equal(await historyReport.locator('.bill-kpis strong').nth(2).innerText(),'2')
        assert.equal(await historyReport.locator('.bill-records').getByText('oldest-model').count(),0)
        if(out)await page.screenshot({path:path.join(out,label+'-Billing-Custom.png')})
        await dates(historyReport,'2026-09-01','2026-09-30')
        await historyReport.getByText('这个时间范围内没有记录。',{exact:true}).waitFor()
        assert.equal(await historyReport.locator('.bill-kpis strong').nth(1).innerText(),'0')
        await openDates(historyReport)
        await page.getByRole('button',{name:'全部日期',exact:true}).click()
        await historyReport.locator('.bill-records').getByText('oldest-model',{exact:true}).waitFor({state:'attached'})
        await historyReport.locator('.bill-records > summary').click()
        await page.evaluate(()=>{window.billingRetryable=false})
        await ui.getByRole('button',{name:'刷新',exact:true}).click()
        await ui.getByText(/当前 Magpie 密钥无权读取/).waitFor()
        assert.doesNotMatch(await ui.innerText(),/0\.016|oldest-model/)
        assert.deepEqual(errors,[])
        console.log('PASS no unsafe offset continuation, all-history and custom date ranges, empty and permission loss: '+label)
        await page.close()
        continue
      }
      if(out) await page.screenshot({path:path.join(out,label+'-Billing-Home.png')})
      await report.getByText('按模型统计',{exact:true}).waitFor()
      assert.match(await report.innerText(),/账单|報表|报表/)
      assert.doesNotMatch(await report.innerText(),/hidden\.example|SECRET|leaked-headers|must-not-render/)
      if(out) await page.screenshot({path:path.join(out,label+'-Billing-Full.png')})
      const totals=report.locator('.bill-kpis')
      assert.equal(await totals.locator('strong').nth(1).innerText(),'393')
      assert.equal(await totals.locator('strong').nth(2).innerText(),'3')
      assert.match(await totals.innerText(),/2[/]3/)
      const metric=report.getByRole('combobox',{name:'用量分布',exact:true})
      const stack=report.locator('.bill-stack')
      const segments=stack.locator('.bill-stack-segment')
      assert.equal(await segments.count(),2)
      assert.equal(new Set(await segments.evaluateAll(nodes=>nodes.map(node=>node.style.color))).size,2)
      const ds=stack.getByRole('button',{name:/2026-12-10 · deepseek\/deepseek-flash · 353/})
      await ds.click()
      const detail=stack.locator('.bill-segment-detail')
      const detailText=await detail.innerText()
      assert.match(detailText,/353 词元/)
      assert.match(detailText,/0[.]0035/)
      assert.match(detailText,/89[.]8%/)
      assert.equal(await ds.getAttribute('aria-pressed'),'true')
      await stack.getByRole('button',{name:/按日期筛选 2026-12-11/}).click()
      await stack.locator('.bill-stack-legend button').filter({hasText:'qwen/astral'}).click()
      assert.match(await detail.innerText(),/未提供/)
      assert.match(await detail.innerText(),/0[.]0025/)
      await report.getByRole('button',{name:'清除筛选'}).click()
      await metric.selectOption('calls')
      assert.match(await stack.locator('.bill-trend-info strong').innerText(),/2$/)
      assert.equal(await segments.count(),3)
      await metric.selectOption('costUsd')
      assert.equal(await report.locator('.bill-trend svg polyline').count(),1)
      assert.equal(await report.locator('.bill-ranking-row').count(),3)
      const widths=await report.locator('.bill-rank-track').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width))
      assert.ok(widths.every(width=>Math.abs(width-widths[0])<1),'comparison bars must share a physical scale')
      await metric.selectOption('input')
      assert.match(await stack.locator('.bill-trend-info strong').innerText(),/275/)
      await metric.selectOption('costUsd')
      const modelBar=report.locator('.bill-ranking-row').filter({hasText:'qwen/astral'})
      await modelBar.click()
      assert.equal(await modelBar.getAttribute('aria-pressed'),'true')
      assert.equal(await report.locator('.bill-records .bill-row summary').count(),1)
      assert.equal(await totals.locator('strong').nth(1).innerText(),'未提供')
      assert.equal(await totals.locator('strong').nth(2).innerText(),'1')
      await modelBar.click()
      await stack.locator('[data-model="deepseek/deepseek-flash"]').click()
      await detail.getByRole('button',{name:/请求明细/}).click()
      assert.equal(await report.locator('.bill-records .bill-row summary').count(),1)
      await report.locator('.bill-records').getByRole('button',{name:'清除筛选'}).click()
      assert.equal(await report.locator('.bill-records .bill-row summary').count(),3)
      const record=report.locator('.bill-records .bill-row summary').first()
      await record.click()
      await report.locator('.bill-records details[open]').getByText('读取缓存',{exact:true}).waitFor()
      assert.match(await report.locator('.bill-records details[open]').innerText(),/总词元消耗\s*未提供/)
      if(out) {
        await report.locator('.bill-records').scrollIntoViewIfNeeded()
        await page.screenshot({path:path.join(out,label+'-Billing-Records.png')})
      }
      await page.evaluate(()=>{window.overviewFail=true})
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      const stale=ui.getByRole('status').filter({hasText:/仍显示上次结果/})
      await stale.waitFor()
      await report.getByRole('status').filter({hasText:/仍显示上次结果/}).waitFor()
      await stale.waitFor()
      await page.evaluate(()=>{window.overviewFail=false;window.billingRetryable=false})
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      await ui.getByText(/当前 Magpie 密钥无权读取/).waitFor()
      assert.equal(await summaryCost.count(),0)
      await report.waitFor()
      await report.getByText(/提示词辅助用量/).waitFor()
      assert.doesNotMatch(await report.innerText(),/hidden\\.example/)
      assert.match(await report.locator('.bill-title-cost b').first().innerText(),/0[.]002/)
      const titleLedger=report.locator('.bill-assistance')
      assert.equal(await titleLedger.getByText('other-model',{exact:true}).count(),5)
      assert.doesNotMatch(await titleLedger.innerText(),/hidden[.]example|SecretABC123|SecretOtherABC|SecretThirdABC|SecretFourthABC/)
      await page.evaluate(()=>{window.billingRetryable=true})
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      await summaryCost.waitFor()
      await report.waitFor()
      await page.evaluate(()=>window.seekDeckReceive({type:'status',status:{
        ready:true,officialKeyReady:false,registry:true,epoch:'mock-new-key',mode:'custom',model:'magpie/primary',format:'completions',
      }}))
      await page.waitForFunction(()=>window.billingOps.filter(m=>m.op==='magpieBillingRead').length>=5)
      await summaryCost.waitFor()
      assert.equal(await page.evaluate(()=>window.billingOps.some(m=>['fetch','chat','request','billingAnalysis','codePreviewShow'].includes(m.op))),false)
      assert.equal(await page.getByRole('switch',{name:/读取脱敏账单/}).count(),0)
      await page.evaluate(()=>{window.summaryOnly=true})
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      await ui.getByRole('heading',{name:'当前密钥汇总'}).waitFor()
      await report.waitFor()
      assert.equal(await report.locator('.bill-kpis strong').nth(1).innerText(),'20')
      assert.equal(await report.locator('.bill-kpis strong').nth(2).innerText(),'9')
      assert.equal(await report.locator('.bill-stack, .bill-records, footer').count(),0)
      await report.getByText(/未能确认逐笔明细仅属于这把密钥/).waitFor()
      if(out) await page.screenshot({path:path.join(out,label+'-Billing-Key-Summary.png')})
      for(const coverage of ['missing','all-missing']){
        await page.evaluate(value=>{window.pricingCoverage=value},coverage)
        const refresh=ui.getByRole('button',{name:'刷新',exact:true})
        await refresh.click()
          await report.waitFor()
        const costs=report.locator('.bill-kpis > div').first()
        assert.equal(await costs.locator('strong').innerText(),'未提供')
        assert.equal(await costs.getByText('0 条提供费用',{exact:true}).count(),coverage==='all-missing'?1:0)
        }
      await page.evaluate(()=>{window.summaryOnly=false;window.mixed=true})
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      await ui.locator('.bill-kpis').getByText('2 条提供费用').waitFor()
      await ui.locator('.bill-trend').getByRole('button',{name:/日期 2026-12-12/}).click()
      await ui.locator('.bill-trend').getByRole('button',{name:/请求明细/}).click()
      assert.equal(await ui.locator('.bill-records .bill-row summary').count(),2)
      assert.equal(await ui.locator('.bill-kpis strong').nth(2).innerText(),'3')
      await ui.locator('.bill-records').getByRole('button',{name:'清除筛选'}).click()
      await metric.selectOption('costUsd')
      assert.match(await ui.locator('.bill-stack-axis button').last().getAttribute('aria-label'),/部分用量未提供/)
      await stack.locator('[data-model=a]').click()
      assert.match(await detail.innerText(),/1[.]5/)
      assert.match(await detail.innerText(),/部分用量未提供/)
      assert.match(await stack.locator('.bill-shares button').filter({hasText:'b'}).innerText(),/[$]0/)
      assert.deepEqual(errors,[])
      console.log('PASS local billing report, inline charts, date filters, details, page retention, back, epoch, and zero chat calls: '+label)
      await page.close()
    }
  } finally {await browser.close();server.close()}
})().catch(error=>{ console.error(error);process.exitCode=1 })
