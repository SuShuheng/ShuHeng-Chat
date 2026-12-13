const assert = require('node:assert/strict')

// Run from the existing glass fixture so Android selects, browser portals,
// and a populated local conversation use the same app entry as the release.
exports.testPageZoom = async ({page, platform, width, height, tab, shot}) => {
  const picker = page.locator('#app-page-zoom')
  const android = platform === 'android'
  const selected = () => android ? picker.locator('span').innerText() : picker.locator('option:checked').innerText()
  const choose = async zoom => {
    if (android) {
      await picker.click()
      await page.locator('[data-settings-picker]').waitFor()
      await withinScreen('[data-settings-picker]')
      await page.getByRole('option',{name:new RegExp('^'+zoom+'%')}).click()
    } else await picker.selectOption(String(zoom))
    await frame(zoom)
    assert.equal(parseInt(await selected(),10),zoom)
  }
  const general = async () => {
    await tab('settings')
    await page.locator('[data-section=general]').click()
    const panel = page.getByTestId('general-appearance')
    if (!await panel.evaluate(e => e.open)) await panel.locator('summary').click()
    await picker.waitFor()
  }
  const withinScreen = async selector => {
    const box = await page.locator(selector).first().boundingBox()
    assert(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 &&
      box.y + box.height <= height + 1, selector + ': ' + JSON.stringify(box))
    return box
  }
  const frame = async (target, h = height) => {
    const facts = await page.evaluate(() => {
      const bounds = s => document.querySelector(s).getBoundingClientRect()
      return [bounds('.glass-app').width,bounds('.glass-app').height,bounds('.glass-dock').bottom,
        bounds('.glass-rail').height,document.documentElement.scrollWidth,
        Number(localStorage.getItem('chat-demo:page-zoom'))]
    })
    const expected = [width,h,h,56 * target / 100,width,target]
    assert(facts.every((n,i) => Math.abs(n - expected[i]) < 1.2), JSON.stringify({facts,expected}))
  }
  await general()
  assert.equal(parseInt(await selected(),10),100)
  assert.equal(await page.locator('[data-page-zoom-setting] input[type=range]').count(),0)
  if (android) await picker.click()
  const options = android ? page.getByRole('option') : picker.locator('option')
  await options.first().waitFor({state:'attached'})
  assert.deepEqual((await options.allTextContents()).map(s=>parseInt(s,10)),[70,80,90,100,110,120])
  if (android) {
    await shot('zoom-options')
    await page.keyboard.press('Escape')
    await page.locator('[data-settings-picker]').waitFor({state:'detached'})
    assert.equal(parseInt(await selected(),10),100)
    await page.locator('#app-text-size').click()
    await page.getByRole('option',{name:'115%'}).click()
  } else await page.locator('#app-text-size').selectOption('115')
  const base = (await page.locator('.glass-crumb').boundingBox()).height
  for (const zoom of [70,120]) {
    await choose(zoom)
    assert.equal(await page.evaluate(() => localStorage.getItem('chat-demo:text-size')), '115')
    assert(Math.abs((await withinScreen('.glass-crumb')).height - base * zoom / 100) < 1)
    assert(await page.locator('[data-glass-controls]').evaluate(e=>e.scrollWidth <= e.clientWidth + 1))
    await shot('appearance-'+zoom)
    await tab('chat')
    await withinScreen('[data-glass-composer]')
    await withinScreen('[data-glass-actions] button:last-child')
    await shot('chat-'+zoom)
    // Add height without changing the synthetic conversation or its message IDs.
    const spacer = await page.addStyleTag({content:
      '[data-conversation-message]:first-child{margin-top:1300px!important}[data-model-reply]{margin-bottom:1500px!important}'})
    await page.locator('[data-model-effort]').click()
    await page.waitForTimeout(230)
    await withinScreen('[data-choice-menu]')
    await page.keyboard.press('Escape')
    await page.locator('textarea').first().focus()
    const small = Math.round(height * .64)
    await page.setViewportSize({width, height:small})
    await page.waitForTimeout(150)
    await frame(zoom,small)
    await page.setViewportSize({width,height})
    await page.waitForTimeout(100)
    await tab('history')
    await frame(zoom)
    await tab('tree')
    await frame(zoom)
    const node = page.locator('[data-branch-node]').first()
    await node.waitFor()
    await page.waitForTimeout(220)
    const before = await node.boundingBox()
    const x = before.x + before.width / 2, y = before.y + before.height / 2
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+36,y+40,{steps:4})
    await page.mouse.up()
    const after = await node.boundingBox()
    assert(Math.abs(after.x-before.x-36)<2 && Math.abs(after.y-before.y-40)<2,
      JSON.stringify({zoom,before,after}))
    await node.press('Enter')
    await page.getByRole('menuitem').first().click()
    await page.locator('[data-page=chat]').waitFor()
    await page.waitForTimeout(200)
    const offset = await page.locator('[data-model-reply]').first().evaluate(el=>{
      let ancestor = el.parentElement
      while(ancestor && getComputedStyle(ancestor).overflowY!=='auto')ancestor=ancestor.parentElement
      return el.getBoundingClientRect().top - ancestor.getBoundingClientRect().top
    })
    assert(offset>=8 && offset<=46, 'branch jump inset: '+offset)
    await spacer.evaluate(e=>e.remove())
    await general()
  }
  for (const zoom of [80,110,90]) await choose(zoom)
  await page.reload()
  await page.locator('[data-pane-frame]').waitFor()
  await frame(90)
  await general()
  assert.equal(await selected(),'90%')
  await shot('appearance')
  await choose(100)
  assert.equal(await page.evaluate(() => localStorage.getItem('chat-demo:text-size')), '115')
  // Each simulated device covers one previous value, including rounding ties.
  const [old,expected] = width===320 ? ['bad',100] : width===360 ? ['123',100] :
    width===834 ? ['95',100] : width===1024 ? ['114.99',110] : ['86.25',90]
  await page.evaluate(raw => localStorage.setItem('chat-demo:page-zoom',raw),old)
  await page.reload()
  await page.locator('[data-pane-frame]').waitFor()
  await frame(expected)
  assert.equal(await page.evaluate(() => localStorage.getItem('chat-demo:text-size')), '115')
}
