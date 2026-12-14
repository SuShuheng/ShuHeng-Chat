const assert=require('node:assert/strict')

async function setZoom(page, target) {
 const picker=page.locator('#app-page-zoom')
 await page.locator('[data-glass-tab=settings]').click()
 if(!await picker.isVisible()){
  const section=page.locator('[data-section=general]')
  if(!await section.isVisible())await page.locator('[data-settings-category-back]').click()
  await section.click()
  const appearance=page.getByTestId('general-appearance')
  if(!await appearance.evaluate(el=>el.open))await appearance.locator('summary').click()
 }
 await picker.waitFor()
 if(await picker.evaluate(el=>el.tagName)==='SELECT')await picker.selectOption(String(target))
 else {
  await picker.click()
  await page.getByRole('option',{name:new RegExp('^'+target+'%')}).click()
 }
 await page.waitForFunction(z=>document.documentElement.style.getPropertyValue('--app-page-zoom')===String(z/100),target)
 assert.equal(await page.evaluate(()=>localStorage.getItem('chat-demo:page-zoom')),String(target))
}

async function measure(page,selector) {
 const item=page.locator(selector).first()
 const box=await item.boundingBox()
 const view=page.viewportSize()
 assert(box&&box.x>=-1&&box.y>=-1&&box.x+box.width<=view.width+1&&box.y+box.height<=view.height+1,selector+': '+JSON.stringify(box))
 return box
}

function expectScale(frames, rules) {
 for (const [name, dimension, minimum] of rules){
  for(const percent of [70,120]){
   const base=frames[100][name][dimension]
   const desired=Math.max(minimum??0,base*percent/100)
   const got=frames[percent][name][dimension]
   assert(Math.abs(desired-got)<1.7,JSON.stringify({name,dimension,base,percent,desired,got}))
  }
 }
}

module.exports={setZoom,measure,expectScale}
