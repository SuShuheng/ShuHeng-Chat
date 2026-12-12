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
const fixtures = [
  { name:'iPhone', viewport:{width:390,height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:2 },
  { name:'iPad', viewport:{width:1024,height:768}, isMobile:false, hasTouch:true, deviceScaleFactor:2 },
]

;(async() => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true})
    for(const {name,...options} of fixtures) {
      const page=await browser.newPage({...options, locale:'zh-CN'})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*', route => route.request().url().startsWith(origin+'/') ? route.continue() : route.abort())
      await page.addInitScript(() => {
        let magpie
        let tries=0
        const ops=window.joinOps=[]
        window.webkit={messageHandlers:{seekDeck:{postMessage:async p=>{
          switch(p.op) {
            case 'status': return {ready:true,registry:true,officialKeyReady:false,epoch:'mock',mode:'official',model:'deepseek-flash',format:'messages'}
            case 'modelConnections': return {connections:[
              {id:'deepseek',kind:'official',label:'DeepSeek',base:'https://api.deepseek.com',format:'messages',hasKey:false},
              ...(magpie?[magpie]:[]),
            ],legacy:{connectionId:'deepseek',modelId:'deepseek-flash'}}
            case 'magpieJoinBrowser': ops.push({op:p.op,base:p.base,fields:Object.keys(p).sort()});return true
            case 'magpieJoin':
              ops.push({op:p.op,base:p.base,id:p.id,fixture:p.password==='test-join-only'})
              if (++tries===1) throw new Error('magpie-join-password')
              return magpie={id:'magpie',kind:'magpie',label:'Magpie',base:'https://magpie.example',format:'responses',hasKey:true}
            case 'modelConnectionCatalog': return {models:[]}
            default: return true
          }
        }}}}
      })
      await page.goto(origin)
      if(options.isMobile) await page.getByRole('button',{name:'打开边栏'}).click()
      await page.getByRole('button',{name:'设置',exact:true}).click()
      await page.getByRole('tab',{name:'模型',exact:true}).click()
      await page.getByTestId('model-providers-group').locator(':scope > summary').click()
      await page.getByRole('button',{name:/Magpie API/}).click()
      await page.getByText('通过 Join 登录',{exact:true}).click()
      const base=page.getByLabel('Magpie 服务域名或 IP:端口',{exact:true})
      const pass=page.getByLabel('Join 加入密码',{exact:true})
      const submit=page.getByRole('button',{name:'加入并保存 API Key'})
      const transport=page.getByLabel('服务协议',{exact:true})
      assert.equal(await transport.inputValue(),'https')
      await base.fill('https://magpie.example')
      assert.equal(await transport.inputValue(),'https')
      assert.equal(await base.inputValue(),'magpie.example')
      await pass.fill('not-valid')
      await page.getByRole('button',{name:'在浏览器打开 /join'}).click()
      const browserMsg=await page.evaluate(()=>window.joinOps[0])
      assert.deepEqual(browserMsg,{op:'magpieJoinBrowser',base:'https://magpie.example',fields:['base','op']})
      await submit.click()
      await page.getByText('Join 密码不正确。',{exact:true}).waitFor()
      assert.equal(await pass.inputValue(),'')
      await pass.fill('test-join-only')
      await submit.click()
      await page.getByText('已保存此设备的专属 API Key。',{exact:true}).waitFor()
      await page.getByText('通过 Join 重新登录',{exact:true}).waitFor()
      await pass.fill('test-join-only')
      await submit.click()
      await page.getByText('已保存此设备的专属 API Key。',{exact:true}).waitFor()
      await base.fill('http://192.168.1.5:3425')
      assert.equal(await transport.inputValue(),'http')
      assert.equal(await base.inputValue(),'192.168.1.5:3425')
      await page.getByText(/HTTP 仅用于受信任的局域网/).waitFor()
      await page.getByRole('button',{name:'在浏览器打开 /join'}).click()
      await transport.selectOption('https')
      await page.getByRole('button',{name:'在浏览器打开 /join'}).click()
      const result=await page.evaluate(()=>({ops:window.joinOps,storage:JSON.stringify({...localStorage,...sessionStorage})}))
      assert.equal(result.ops[2].fixture,true)
      assert.equal(result.ops[3].id,'magpie')
      assert.equal(result.ops[2].base,'https://magpie.example')
      assert.equal(result.ops[4].base,'http://192.168.1.5:3425')
      assert.equal(result.ops[5].base,'https://192.168.1.5:3425')
      assert(!result.storage.includes('test-join-only') && !result.storage.includes('not-valid'))
      assert.deepEqual(errors,[])
      console.log('PASS Magpie Join, wrong password, isolated browser open, key metadata and rejoin: '+name)
      await page.close()
    }
  } finally { if(browser) await browser.close();server.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
