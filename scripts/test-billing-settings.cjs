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
      page.on('pageerror',error=>errors.push(String(error)))
      await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
      await page.addInitScript(android => {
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
            if(window.summaryOnly) return {status:'available',rows:[],quotas,hasMore:false,
              summary:{calls:9,input:12,output:3,cacheRead:5,cacheWrite:0,costUsd:0.012,
                ...(window.pricingCoverage==='missing'?{}:{unpriced:window.pricingCoverage==='all-missing'?9:2})}};
            if(msg.period==='30d') return {status:'unavailable',reason:'unscoped',rows:[],quotas,hasMore:false}
            if(msg.period==='today') {
              await new Promise(r=>setTimeout(r,600))
              return {status:'available',rows:[{model:'should-not-render',day:'2026-12-12',input:250,costUsd:0.3}],quotas,hasMore:false}
            }
            if(window.overviewFail && !msg.offset) return {status:'unavailable',reason:'transient',rows:[],quotas:[],hasMore:false}
            if(msg.offset===50) return {status:'unavailable',reason:window.billingRetryable?'transient':'forbidden',rows:[],quotas,hasMore:false}
            // Live inserts caused the last row from the first page to move to page two.
            if(msg.offset===25) return {status:'available',rows:[
              {model:'qwen/astral',day:'2026-12-11',input:100,output:50,cacheRead:25,costUsd:0.0025,status:200},
              {model:'qwen/astral',day:'2026-12-11',input:900,output:150,costUsd:0.1},
            ],quotas,hasMore:true,nextOffset:50}
            return {status:'available',rows:[
              {model:'qwen/astral',day:'2026-12-11',input:100,output:50,cacheRead:25,costUsd:0.0025,status:200,headers:'leaked-headers'},
              {model:'deepseek/deepseek-flash',day:'2026-12-10',input:250,output:100,cacheRead:0,cacheWrite:3,costUsd:0.0035,status:200},
              {model:'hidden.example/SECRET',day:'2026-12-10',status:499,input:25,output:5,cacheRead:10,cacheWrite:0,costUsd:0},
              {model:'must-not-render',day:'2026-02-31',input:999999},
            ],quotas,hasMore:true,nextOffset:25}
          }
          return true
        }}}}
      }, Boolean(android))
      await page.goto(origin)
      const open = async () => {
        if(phone) await page.getByRole('button',{name:'打开边栏'}).click()
        await page.getByRole('button',{name:'设置',exact:true}).click()
        await page.getByRole(phone?'button':'tab',{name:'账单',exact:true}).click()
        return page.locator('[data-billing-settings]')
      }
      const ui = await open()
      page.setDefaultTimeout(8000)
      const summaryCost = ui.getByText(/^(?:US)?\$0\.006$/)
      await summaryCost.waitFor()
      assert.equal(await ui.locator('details').count(),0)
      assert.match(await ui.innerText(),/部分记录，未覆盖整个时段/)
      const detailed = ui.getByRole('button',{name:'查看详细账单',exact:false})
      if(out) fs.mkdirSync(out,{recursive:true})
      if(out) await page.screenshot({path:path.join(out,label+'-Billing-Home.png')})
      await detailed.click()
      const report = page.locator('dialog.bill-report[open]')
      await report.waitFor()
      const box = await report.boundingBox()
      assert.equal(box.x,0);assert.equal(box.y,0)
      assert.equal(box.width,await page.evaluate(()=>innerWidth))
      assert.equal(box.height,await page.evaluate(()=>innerHeight))
      await report.getByRole('heading',{name:'按模型统计'}).waitFor()
      assert.match(await report.innerText(),/账单|報表|报表/)
      assert.doesNotMatch(await report.innerText(),/hidden\.example|SECRET|leaked-headers|must-not-render/)
      if(out) await page.screenshot({path:path.join(out,label+'-Billing-Full.png')})
      const totals=report.locator('.bill-kpis')
      assert.equal(await totals.locator('strong').nth(1).innerText(),'393')
      assert.equal(await totals.locator('strong').nth(2).innerText(),'3')
      assert.match(await totals.innerText(),/2[/]3/)
      const metric=report.getByRole('combobox',{name:'每日趋势',exact:true})
      const stack=report.locator('.bill-stack')
      const segments=stack.locator('rect.bill-stack-segment')
      assert.equal(await segments.count(),2)
      assert.equal(new Set(await segments.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('fill')))).size,2)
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
      await report.getByRole('button',{name:'折线',exact:true}).click()
      await metric.selectOption('costUsd')
      assert.equal(await report.locator('.bill-trend svg polyline').count(),1)
      assert.equal(await report.locator('.bill-ranking-row').count(),3)
      const widths=await report.locator('.bill-rank-track').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width))
      assert.ok(widths.every(width=>Math.abs(width-widths[0])<1),'comparison bars must share a physical scale')
      await report.getByRole('combobox',{name:'每日趋势',exact:true}).selectOption('input')
      assert.match(await report.locator('.bill-trend-info strong').innerText(),/275/)
      await report.getByRole('combobox',{name:'每日趋势',exact:true}).selectOption('costUsd')
      const modelBar=report.locator('.bill-ranking-row').filter({hasText:'qwen/astral'})
      await modelBar.click()
      assert.equal(await modelBar.getAttribute('aria-pressed'),'true')
      assert.equal(await report.locator('.bill-records summary').count(),1)
      assert.equal(await totals.locator('strong').nth(1).innerText(),'未提供')
      assert.equal(await totals.locator('strong').nth(2).innerText(),'1')
      await modelBar.click()
      const day=report.getByRole('button',{name:/按日期筛选 2026-12-11/})
      await day.click()
      await report.locator('.bill-controls .bill-chip').filter({hasText:'2026-12-11'}).waitFor()
      assert.equal(await report.locator('.bill-records summary').count(),1)
      await report.getByRole('button',{name:'清除筛选'}).click()
      assert.equal(await report.locator('.bill-records summary').count(),3)
      const record=report.locator('.bill-records summary').first()
      await record.click()
      await report.locator('.bill-records details[open]').getByText('读取缓存',{exact:true}).waitFor()
      assert.match(await report.locator('.bill-records details[open]').innerText(),/总词元消耗\s*未提供/)
      if(out) {
        await report.locator('.bill-records').scrollIntoViewIfNeeded()
        await page.screenshot({path:path.join(out,label+'-Billing-Records.png')})
      }
      const next=report.locator('footer').getByRole('button',{name:'下一页'})
      await next.click()
      await report.getByText('网关第 2 批',{exact:true}).waitFor()
      // Home figures remain stable while browsing another window.
      assert.equal(await summaryCost.count(),1)
      assert.equal(await report.getByText('deepseek/deepseek-flash',{exact:true}).count(),0)
      await next.click()
      await report.getByRole('status').filter({hasText:/仍显示上次结果/}).waitFor()
      await report.getByText('网关第 2 批',{exact:true}).waitFor()
      if(android) {
        assert.equal(await page.evaluate(()=>document.dispatchEvent(new Event('seekdeck:android-back',{cancelable:true}))),false)
      } else {
        await page.keyboard.press('Escape')
      }
      await report.waitFor({state:'detached'})
      await summaryCost.waitFor()
      await page.evaluate(()=>{window.overviewFail=true})
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      const stale=ui.getByRole('status').filter({hasText:/仍显示上次结果/})
      await stale.waitFor()
      await detailed.click()
      await report.getByRole('status').filter({hasText:/仍显示上次结果/}).waitFor()
      await report.getByRole('button',{name:'返回账单设置'}).click()
      await stale.waitFor()
      await page.evaluate(()=>{window.overviewFail=false})
      await detailed.click()
      await report.waitFor()
      await next.click()
      await report.getByText('网关第 2 批',{exact:true}).waitFor()
      await page.evaluate(()=>{window.billingRetryable=false})
      await next.click()
      await report.waitFor({state:'detached'})
      await ui.getByText(/当前 Magpie 密钥无权读取/).waitFor()
      assert.equal(await summaryCost.count(),0)
      await detailed.click()
      await report.waitFor()
      await report.getByText(/提示词辅助用量/).waitFor()
      assert.doesNotMatch(await report.innerText(),/hidden\\.example/)
      assert.match(await report.locator('.bill-title-cost b').first().innerText(),/0[.]002/)
      const titleLedger=report.locator('.bill-assistance')
      assert.equal(await titleLedger.getByText('other-model',{exact:true}).count(),5)
      assert.doesNotMatch(await titleLedger.innerText(),/hidden[.]example|SecretABC123|SecretOtherABC|SecretThirdABC|SecretFourthABC/)
      await report.getByRole('button',{name:'返回账单设置'}).click()
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      await summaryCost.waitFor()
      await detailed.click()
      await report.waitFor()
      await page.evaluate(()=>window.seekDeckReceive({type:'status',status:{
        ready:true,officialKeyReady:false,registry:true,epoch:'mock-new-key',mode:'custom',model:'magpie/primary',format:'completions',
      }}))
      await report.waitFor({state:'detached'})
      await summaryCost.waitFor()
      assert.equal(await page.evaluate(()=>window.billingOps.some(m=>['fetch','chat','request','billingAnalysis','codePreviewShow'].includes(m.op))),false)
      assert.equal(await page.getByRole('switch',{name:/读取脱敏账单/}).count(),0)
      await page.evaluate(()=>{window.summaryOnly=true})
      await ui.getByRole('button',{name:'刷新',exact:true}).click()
      await ui.getByText(/当前密钥汇总 · API 调用次数 9/).waitFor()
      await detailed.click()
      await report.waitFor()
      assert.equal(await report.locator('.bill-kpis strong').nth(1).innerText(),'20')
      assert.equal(await report.locator('.bill-kpis strong').nth(2).innerText(),'9')
      assert.equal(await report.locator('.bill-stack, .bill-records, footer').count(),0)
      await report.getByText(/未能确认逐笔明细仅属于这把密钥/).waitFor()
      if(out) await page.screenshot({path:path.join(out,label+'-Billing-Key-Summary.png')})
      await report.getByRole('button',{name:'返回账单设置'}).click()
      for(const coverage of ['missing','all-missing']){
        await page.evaluate(value=>{window.pricingCoverage=value},coverage)
        const refresh=ui.getByRole('button',{name:'刷新',exact:true})
        await refresh.click()
        await detailed.click()
        await report.waitFor()
        const costs=report.locator('.bill-kpis > div').first()
        assert.equal(await costs.locator('strong').innerText(),'未提供')
        assert.equal(await costs.getByText('0 条提供费用',{exact:true}).count(),coverage==='all-missing'?1:0)
        await report.getByRole('button',{name:'返回账单设置'}).click()
      }
      assert.deepEqual(errors,[])
      console.log('PASS local billing report, fullscreen, date filters, details, page retention, back, epoch, and zero chat calls: '+label)
      await page.close()
    }
  } finally {await browser.close();server.close()}
})().catch(error=>{ console.error(error);process.exitCode=1 })
