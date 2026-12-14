const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(process.argv[2])
const origin = 'http://127.0.0.1:35007'
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'}
const launch = () => chromium.launch({executablePath:process.argv[3],headless:true})
async function pageFor(browser, device) {
  const page = await browser.newPage({
    viewport:{width:device.width,height:device.height},userAgent:'Mozilla/5.0 ('+device.ua+') AppleWebKit/605.1.15',
    locale:'zh-CN',hasTouch:true,isMobile:device.mobile,
  })
  page.setDefaultTimeout(15000)
  await page.route('**/*', async route=>{
    const url=route.request().url()
    if(url.startsWith('data:')||url.startsWith('blob:'))return route.continue()
    if(!url.startsWith(origin+'/'))return route.abort()
    const pathname=decodeURIComponent(new URL(url).pathname)
    const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname))
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())
      return route.fulfill({status:404,body:'Not found'})
    return route.fulfill({path:file,contentType:mime[path.extname(file)]??'application/octet-stream'})
  })
  return page
}
module.exports={launch,pageFor,origin}
