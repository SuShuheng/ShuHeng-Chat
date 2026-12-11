// This captures a design preview only; a native render still requires an APK on a device.
const { chromium }=require('playwright-core')
const fs=require('node:fs')
const path=require('node:path')
const [stickers, executablePath, output]=process.argv.slice(2)
const data=(i)=>'data:image/png;base64,'+fs.readFileSync(path.join(stickers,`resume-${i}.png`)).toString('base64')
async function main() {
  fs.mkdirSync(output,{recursive:true})
  const browser=await chromium.launch({executablePath,headless:true})
  try {
    for(const p of [
      {name:'android-phone-startup-preview',width:393,height:852,ink:'#5b606d',bg:'#ffffff',i:1,caption:'正在打开聊天…',rot:2},
      {name:'android-tablet-return-preview',width:1024,height:768,ink:'#b1b3bb',bg:'#141416',i:2,caption:'正在穿梭时间！',rot:-2},
    ]){
      const page=await browser.newPage({viewport:{width:p.width,height:p.height},deviceScaleFactor:1})
      await page.setContent(`<!DOCTYPE html><html lang="zh-CN"><meta charset="UTF-8"><style>
      *{box-sizing:border-box}
      body{margin:0;height:100dvh;background:${p.bg};color:${p.ink};font:500 15px system-ui, sans-serif;display:grid;place-items:center}
      main{text-align:center;display:grid;justify-items:center;gap:14px;padding:8px 20px}
      img{width:min(148px,38vw,43vh);aspect-ratio:1;transform:rotate(${p.rot}deg);object-fit:contain}
      </style><main><img alt="" src="${data(p.i)}"><span>${p.caption}</span></main></html>`)
      await page.locator('img').evaluate(im=>im.decode())
      await page.screenshot({path:path.join(output,p.name+'.png')})
      await page.close()
    }
  } finally { await browser.close() }
}
main().catch(error=>{console.error(error);process.exitCode=1})
