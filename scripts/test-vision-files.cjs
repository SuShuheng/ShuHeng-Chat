const { installTurnTitleFixture } = require('./mock-turn-title.cjs')
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const [assets, executablePath] = process.argv.slice(2)
const root = path.resolve(assets)
function pdfFixture(pageCount, minBytes) {
  const refs=Array.from({length:pageCount},(_,i)=>i+4+' 0 R').join(' ')
  const rawText='BT /F1 20 Tf 50 700 Td (Synthetic regression page) Tj ET'
  const objects=['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Count '+pageCount+'/Kids['+refs+']>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  for(let i=0;i<pageCount;i++) objects.push('<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents '+(pageCount+4)+' 0 R>>')
  objects.push('<</Length '+rawText.length+'>>\nstream\n'+rawText+'\nendstream')
  let start='%PDF-1.4\n'
  const offsets=[]
  for(const object of objects){offsets.push(start.length);start+=offsets.length+' 0 obj\n'+object+'\nendobj\n'}
  start+=('%'+ ' '.repeat(Math.max(0,minBytes-start.length))+'\n')
  const xref=start.length
  start+='xref\n0 '+(offsets.length+1)+'\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<</Root 1 0 R/Size '+(offsets.length+1)+'>>\nstartxref\n'+xref+'\n%%EOF\n'
  return Buffer.from(start)
}
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml', '.woff2':'font/woff2', '.ttf':'font/ttf' }
const server = http.createServer((req,res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const p = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!p.startsWith(root+path.sep) || !fs.statSync(p).isFile()) { res.writeHead(404).end(); return }
    res.writeHead(200, {'Content-Type': mime[path.extname(p)] || 'application/octet-stream'})
    fs.createReadStream(p).pipe(res)
  } catch { res.writeHead(404).end() }
})
;(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  let browser
  try {
    browser=await chromium.launch({executablePath,headless:true})
    for (const format of ['messages','completions','responses']) {
      const page=await browser.newPage({viewport:{width:1024,height:768},locale:'zh-CN'})
      const errors=[]
      const crossOrigin=[]
      page.on('pageerror',err=>errors.push(String(err)))
      await page.route('**/*',r=>{
        if(r.request().url().startsWith(origin+'/'))return r.continue()
        crossOrigin.push(r.request().url());return r.abort()
      })
      await installTurnTitleFixture(page)
      await page.addInitScript(protocol=>{
        const selected={connectionId:'fixture',modelId:'vision-model'}
        localStorage.setItem('chat-demo:model-catalog-v1',JSON.stringify({
          defaultRef:selected,favorites:[selected],directory:{fixture:[{id:'vision-model', supportsVision:true}]},manual:{},efforts:{},
        }))
        window.mockVision={prepared:[],wire:[],unbound:[]}
        const decode = body=>new TextDecoder().decode(Uint8Array.from(atob(body),c=>c.charCodeAt(0)))
        const enc=text=>btoa(String.fromCharCode(...new TextEncoder().encode(text)))
        window.webkit={messageHandlers:{seekDeck:{postMessage:async req=>{
          if(req.op==='status')return {ready:true,registry:true,officialKeyReady:false,mode:'official',model:'deepseek-flash',format:'messages',epoch:'test'}
          if(req.op==='modelConnections')return {connections:[
            {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:false},
            {id:'fixture',kind:'custom',label:'Vision fixture',base:'https://fixture.invalid',format:protocol,hasKey:true},
          ],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
          if(req.op==='prepareVisionFile'){
            const text=decode(req.body)
            if(req.kind==='pdf' && text.includes('/Count 125')) {
              window.mockVision.prepared.push({kind:'pdf',budget:req.pageBudget,bytes:text.length,range:req.pageRange})
              const first=req.pageRange?33:1, last=req.pageRange?68:125
              return {chunks:Array.from({length:Math.ceil((last-first+1)/16)},(_,i)=>{
                const start=first+i*16,end=Math.min(start+15,last)
                return {firstPage:start,lastPage:end,text:'Page '+start+': chunk contains pages through '+end}
              })}
            }
            if(req.kind==='pdf' && text.includes('/Count 9')) {
              window.mockVision.prepared.push({kind:'pdf',budget:req.pageBudget,bytes:text.length})
              return {text:'Page 1: Synthetic regression page; Page 9: last page not dropped'}
            }
            if(req.kind==='pdf' && text.includes('locked-fixture'))return {error:'pdfLocked'}
            window.mockVision.prepared.push({kind:req.kind,text})
            return req.kind==='pdf'?['UEFHRTI=','UEFHRTE=']:['SU1BR0U=']
          }
          if(req.op==='publicPricing')throw new Error('No live pricing requests in tests')
          if(req.op!=='request')return {status:'denied'}
          if(!req.target||req.route!=='/anthropic/v1/messages'){
            window.mockVision.unbound.push({route:req.route,target:req.target,purpose:req.purpose})
            throw new Error('Unexpected upload or first-party route')
          }
          const body=JSON.parse(decode(req.body))
          const { id,format,target }=req
          window.mockVision.wire.push({format,target,body})
          const answer='视觉测试回复 '+window.mockVision.wire.length
          const sse=protocol==='messages'?[
            {type:'message_start',message:{id,model:'vision-model'}},
            {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
            {type:'content_block_delta',index:0,delta:{type:'text_delta',text:answer}},
            {type:'content_block_stop',index:0},
            {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null}},
            {type:'message_stop'},
          ]:protocol==='responses'?[
            {type:'response.output_text.delta',delta:answer},
            {type:'response.completed',response:{id,status:'completed'}},
          ]:[{id,model:'vision-model',choices:[{delta:{content:answer},finish_reason:'stop'}]}]
          setTimeout(()=>{
            window.seekDeckReceive({type:'response',id,status:200,contentType:'text/event-stream'})
            window.seekDeckReceive({type:'data',id,data:enc(sse.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join(''))})
            window.seekDeckReceive({type:'end',id})
          },35)
          return true
        }}}}
      },format)
      await page.goto(origin)
      const composer=page.locator('textarea:visible').first()
      const picker=page.locator('input[type="file"][accept*=".pdf"]')
      await picker.waitFor({state:'attached'})
      const waitReady=()=>page.waitForFunction(()=>document.querySelector('button[aria-label="发送"][aria-disabled="false"]'))
      assert((await picker.getAttribute('accept')).includes('.heic'))
      await picker.setInputFiles([
        {name:'medical-fixture.png',mimeType:'image/png',buffer:Buffer.from('image fixture')},
        {name:'report-fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.5 mock PDF format')},
      ])
      await page.waitForFunction(()=>document.body.innerText.includes('report-fixture.pdf'))
      await waitReady()
      assert.deepEqual(await page.evaluate(()=>window.mockVision.prepared.map(f=>f.kind)),['pdf'],'only the PDF is prepared before Send')
      assert.deepEqual(await page.evaluate(()=>window.mockVision.wire),[])
      await composer.press('Enter')
      await page.getByText('视觉测试回复 1',{exact:true}).waitFor({timeout:5000})
      const report=await page.evaluate(()=>window.mockVision)
      assert.deepEqual(report.prepared.map(f=>f.kind),['pdf','image'])
      assert(report.prepared[0].text.startsWith('%PDF-'))
      assert.deepEqual(report.unbound,[])
      assert.deepEqual(report.wire[0].target,{connectionId:'fixture',modelId:'vision-model'})
      const turns=format==='responses'?report.wire[0].body.input:report.wire[0].body.messages
      const user=turns.find(turn=>turn.role==='user')
      assert.equal(user.content.length,3)
      const values=['SU1BR0U=','UEFHRTI=','UEFHRTE=']
      for(const [i,part] of user.content.entries()){
        const uri='data:image/jpeg;base64,'+values[i]
        if(format==='messages') assert.deepEqual(part,{type:'image',source:{type:'base64',media_type:'image/jpeg',data:values[i]}})
        if(format==='completions') assert.deepEqual(part,{type:'image_url',image_url:{url:uri,detail:'auto'}})
        if(format==='responses') assert.deepEqual(part,{type:'input_image',image_url:uri,detail:'auto'})
      }
      const payload=JSON.stringify(report.wire[0].body)
      assert(!payload.includes('%PDF')&&!payload.includes('file_id'))
      // The image-only first question and its answer must remain in the next turn context.
      await composer.fill('请继续分析刚才的图像')
      await composer.press('Enter')
      await page.getByText('视觉测试回复 2',{exact:true}).waitFor({timeout:5000})
      const later=await page.evaluate(()=>window.mockVision.wire[1])
      const laterTurns=format==='responses'?later.body.input:later.body.messages
      assert.equal(laterTurns.filter(turn=>turn.role==='user').length,2)
      assert.equal(laterTurns.find(turn=>turn.role==='user').content.length,3)
      await picker.setInputFiles({name:'nine-pages.pdf',mimeType:'application/pdf',buffer:pdfFixture(9,6_600_000)})
      await composer.fill('读取这个 9 页附件')
      await waitReady()
      await composer.press('Enter')
      await page.getByText('视觉测试回复 3',{exact:true}).waitFor({timeout:10000})
      const long=await page.evaluate(()=>window.mockVision)
      const bytes=JSON.stringify(long.wire.at(-1).body)
      assert(bytes.includes('last page not dropped') && bytes.includes('Local PDF text or OCR'))
      assert(!bytes.includes('Synthetic regression page) Tj') && long.prepared.some(entry=>entry.bytes>=6_600_000 && entry.budget===8))
      const longFixture={name:'scanned-125-pages.pdf',mimeType:'application/pdf',buffer:pdfFixture(125,8_400_000)}
      await picker.setInputFiles(longFixture)
      await composer.fill('阅读超过 100 页的附件')
      await waitReady()
      await composer.press('Enter')
      await page.getByText('视觉测试回复 4',{exact:true}).waitFor({timeout:10000})
      const full = await page.evaluate(()=>window.mockVision.wire.at(-1).body)
      const fullTurn=(format==='responses'?full.input:full.messages).filter(turn=>turn.role==='user').at(-1)
      const getSpans=turn=>(Array.isArray(turn.content)?turn.content.map(p=>p.text??'').join('\n'):turn.content)
        .split('\n').filter(line=>line.startsWith('{"file":') && line.includes('"firstPage"'))
        .map(line=>{const v=JSON.parse(line);return [v.firstPage,v.lastPage]})
      assert.deepEqual(getSpans(fullTurn),[[1,16],[17,32],[33,48],[49,64],[65,80],[81,96],[97,112],[113,125]])
      assert(!JSON.stringify(fullTurn).includes('%PDF'))
      await picker.setInputFiles(longFixture)
      assert.equal(await page.getByText('PDF 页码（可选）',{exact:true}).count(),0)
      assert.equal(await page.getByRole('textbox',{name:'PDF 页码（可选）'}).count(),0)
      await composer.fill('阅读整份 PDF')
      await waitReady()
      await composer.press('Enter')
      await page.getByText('视觉测试回复 5',{exact:true}).waitFor({timeout:10000})
      const rangeReport=await page.evaluate(()=>window.mockVision)
      const selected=rangeReport.wire.at(-1).body
      const selectedTurn=(format==='responses'?selected.input:selected.messages).filter(turn=>turn.role==='user').at(-1)
      assert.deepEqual(getSpans(selectedTurn),getSpans(fullTurn))
      assert(rangeReport.prepared.every(x=>!x.range))
      await picker.setInputFiles({name:'locked.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-locked-fixture')})
      await composer.fill('检查加密附件')
      await composer.press('Enter')
      await page.getByText(/PDF 有密码保护/).waitFor({timeout:5000})
      assert.equal(await page.evaluate(()=>window.mockVision.wire.length),5)
      assert.deepEqual(await page.evaluate(()=>window.mockVision.unbound),[])
      assert.deepEqual(crossOrigin,[])
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('PASS file picker image+PDF, local raster bridge, image-only replay, long 125-page PDF chunks and whole-PDF page coverage, locked PDF fails without dispatch, three request protocols; no first-party upload or external network')
  } finally { if(browser) await browser.close(); server.close() }
})().catch(error=>{ console.error(error);process.exitCode=1 })
