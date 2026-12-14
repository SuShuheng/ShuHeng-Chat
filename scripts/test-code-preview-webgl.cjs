const {chromium,webkit}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')

const [dist,chrome,shots]=process.argv.slice(2)
const bootstrap=fs.readFileSync(path.join(dist,'preview-three-r160.txt'),'utf8')
const classic=fs.readFileSync(path.join(dist,'preview-three-r158.txt'),'utf8')
const classicTag=/<script\s+src\s*=\s*(["'])https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.158\.0\/build\/three\.min\.js\1\s*>\s*<\/script\s*>/
const layout=fs.readFileSync(path.join(dist,'preview-fit.txt'),'utf8')
const aliasA='https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js'
const aliasB='https://unpkg.com/three@0.160.0/build/three.module.js'
const knownPixels=[255,0,0,255]
const fixture=String.raw`<canvas id="draw" width="32" height="32"></canvas>
<script type="module">
 const first=await import('__FIRST__')
 const second=await import('__SECOND__')
 if (first!==second) throw Error('aliases did not resolve to the same local module')
 const r=new first.WebGLRenderer({canvas:document.querySelector('#draw'),preserveDrawingBuffer:true})
 r.setClearColor(0xff0000,1)
 r.clear()
 const gl=r.getContext(),pixel=new Uint8Array(4)
 gl.readPixels(1,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
 document.body.dataset.result=JSON.stringify({revision:first.REVISION,pixel:[...pixel],bridge:!!globalThis.AndroidSeekDeck||!!globalThis.webkit?.messageHandlers?.seekDeck})
 fetch('https://offline-test.invalid/no-network').catch(()=>{document.body.dataset.network='blocked'})
</script>`;
const testSource=fixture.replace('__FIRST__',aliasA).replace('__SECOND__',aliasB)
const classicSource='<script src=\'https://cdn.jsdelivr.net/npm/three@0.158.0/build/three.min.js\'></script>'+
 fixture.replace('<script type="module">','<script>')
   .replace(" const first=await import('__FIRST__')"," const first=globalThis.THREE")
   .replace(" const second=await import('__SECOND__')"," const second=globalThis.THREE")
const privateSource=process.env.HTML_3D_PRIVATE_FIXTURE?fs.readFileSync(process.env.HTML_3D_PRIVATE_FIXTURE,'utf8'):null
const allowed="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
const escape=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const escapeAttr=s=>s.replaceAll('"','&quot;')
function doc(source,wrapped,local){
 const usesModule=local&&(source.includes(aliasA)||source.includes(aliasB))
 const policy=usesModule?allowed:allowed.replace("'unsafe-inline' blob:;","'unsafe-inline';")
 const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+(usesModule?bootstrap:'')+layout+(local?source.replace(classicTag,()=>classic):source)
 if(!wrapped)return html
 const parent=policy.replace("frame-src 'none'","frame-src about:").replace("child-src 'none'; ","")
 return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+escapeAttr(parent)+'">'+
  '<style>html,body{margin:0;width:100%;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>'+
  '<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="'+escape(html)+'"></iframe>'
}
const server=http.createServer((req,res)=>{
 const params=new URL(req.url,'http://localhost').searchParams
 res.setHeader('Content-Type','text/html; charset=utf-8')
 res.end(doc(params.has('original')?(privateSource||''):params.has('classic')?classicSource:testSource,!params.has('android'),!params.has('baseline')))
})

;(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const base='http://127.0.0.1:'+server.address().port+'/'
 const useWebKit=process.env.HTML_3D_WEBKIT==='1'
 const browser=useWebKit?await webkit.launch({headless:true}):
  await chromium.launch({executablePath:chrome,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking']})
 try{
  for(const device of [{name:'iPhone',width:390,height:844},{name:'iPad',width:1024,height:768},{name:'Android',width:412,height:915}]){
   const page=await browser.newPage({viewport:{width:device.width,height:device.height}})
   const nonlocal=[]
   await page.route('**/*',r=>{
    const url=r.request().url()
    // WebKit reports blob module requests through the interceptor even when
    // they resolve entirely in memory. Do not miscount those as network.
    if(url.startsWith(base)||url.startsWith('blob:null/')||url.startsWith('blob:'+base.slice(0,-1)+'/'))return r.continue()
    nonlocal.push(url)
    return r.abort()
   })
   const query=device.name==='Android'?'android&':''
   await page.goto(base+'?'+query)
   const frame=()=>device.name==='Android'?page.mainFrame():page.frames()[1]
   await frame().waitForFunction(()=>document.body.dataset.result&&document.body.dataset.network==='blocked')
   assert.deepEqual(await frame().evaluate(()=>JSON.parse(document.body.dataset.result)),{revision:'160',pixel:knownPixels,bridge:false})
   assert.deepEqual(nonlocal,[],'preview attempted an external network request')
   await page.goto(base+'?'+query+'classic')
   await frame().waitForFunction(()=>document.body.dataset.result&&document.body.dataset.network==='blocked')
   assert.deepEqual(await frame().evaluate(()=>JSON.parse(document.body.dataset.result)),{revision:'158',pixel:knownPixels,bridge:false})
   assert.deepEqual(nonlocal,[],'classic preview attempted an external network request')
   if(privateSource){
    const privateClassic=classicTag.test(privateSource)
    // Replay privately, never store the real chat or source in this repository.
    await page.goto(base+'?'+query+'original&baseline')
    await frame().waitForFunction(classic=>document.querySelector('#loadingText')?.textContent.includes(classic?'Three.js 加载失败':'3D 场景加载失败'),privateClassic)
    await page.goto(base+'?'+query+'original')
    await frame().waitForFunction(classic=>{
      const load=document.querySelector('#loading')
      return document.querySelector('canvas') && (!load || getComputedStyle(load).display==='none') &&
        Number(document.querySelector(classic?'#speedValue':'#speed')?.textContent)>0
    },privateClassic,{timeout:25000})
    await frame().locator('#reset').click()
    assert.deepEqual(nonlocal,[],'the original scene attempted an external network request')
    if(shots){
     fs.mkdirSync(shots,{recursive:true})
     await page.screenshot({path:path.join(shots,device.name+'-Pelican-WebGL.png')})
    }
   }
   console.log('PASS',useWebKit?'WebKit':'Chromium',device.name,privateSource?'WebGL pixels, offline isolation, and original scene with controls':'WebGL pixels and offline isolation')
   await page.close()
  }
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1})
