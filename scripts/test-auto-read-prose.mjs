import assert from 'node:assert/strict'
import {newProseReader,spokenProse} from '../web/src/services/speech/spokenProse.ts'

const reader = newProseReader()
assert.deepEqual(reader.take('第一句正在',false,0),[])
assert.deepEqual(reader.take('第一句正在输出。',false,0),[])
assert.deepEqual(reader.take('第一句正在输出。\n\n',false,0),['第一句正在输出。'])
assert.deepEqual(reader.take('第一句正在输出。\n\n```html\n<script>secret();</script>\n',false,0),[])
assert.deepEqual(reader.take('第一句正在输出。\n\n```html\n<script>secret();</script>\n```\n\n![未完成的图片',false,0),[])
assert.deepEqual(reader.take('第一句正在输出。\n\n```html\n<script>secret();</script>\n```\n\n![未完成的图片](https://example.com/photo.png)\n\n最后一句',false,0),[])
assert.deepEqual(reader.take('第一句正在输出。\n\n```html\n<script>secret();</script>\n```\n\n![未完成的图片](https://example.com/photo.png)\n\n最后一句',true),['最后一句'])
const raw = '# A heading\n\nA [spoken link](https://example.com) and `private_code()` thing.\n\n~~~js\nconst silence=42\n~~~\n\n    indented_code\n\n<figure><svg><text>Not spoken</text></svg></figure>\n\nFinal paragraph with **emphasis**.\n\n| A | B |\n| - | - |\n| SECRET | DATA |'
assert.equal(spokenProse(raw).trim(),'A heading\nA spoken link and thing.\nFinal paragraph with emphasis.')
const long = newProseReader()
const chunks=long.take('文'.repeat(500)+'\n\n',false,0)
assert.equal(chunks[0].length,400)
assert.equal(chunks[1].length,100)
console.log('PASS stream starts at a sentence, skips partial Markdown/code/images/HTML/tables, drains the tail once and bounds chunks')

const table=newProseReader()
assert.deepEqual(table.take('| Confidential. | Value |',false,0),[])
assert.deepEqual(table.take('| Confidential. | Value |\n| --- | --- |\n| Internal | 42 |\n\nFinal answer. More',false,0),[])
assert.deepEqual(table.take('| Confidential. | Value |\n| --- | --- |\n| Internal | 42 |\n\nFinal answer. More',true),['Final answer. More'])
const nested='Intro. Next\n\n![Nested **secret.** [internal link.](https://example.com)](https://example.com/private.png)\n\nDone with $5 when x < 10.'
for(let split=0;split<nested.length;split++){
  const test=newProseReader()
  const all=[...test.take(nested.slice(0,split),false,0),...test.take(nested,true)].join(' ').replace(/\s+/gu,' ')
  assert.equal(all,'Intro. Next Done with $5 when x < 10.',String(split))
}
const giant='Before.\n\n```json\n'+('private-code '.repeat(3600))+'\n```\n\nAfter excluded content.'
const big=newProseReader()
assert.deepEqual(big.take(giant.slice(0,31000),false,0),['Before.'])
assert.deepEqual(big.take(giant,true),['After excluded content.'])
console.log('PASS cumulative Markdown table lookahead, every nested-image split, literal dollars/comparators and huge skipped code')

const openInline = newProseReader()
assert.deepEqual(openInline.take('Intro `SECRET.\n#',false,0),[])
assert.deepEqual(openInline.take('Intro `SECRET.\n#tail` Done.',true),['Intro Done.'])
const openImage = newProseReader()
assert.deepEqual(openImage.take('Intro!',false,0),[])
assert.deepEqual(openImage.take('Intro![SECRET.\n#',false,200),[])
assert.deepEqual(openImage.take('Intro![SECRET.\n#tail](image.png)',true),['Intro'])
const beforePipe = newProseReader()
assert.deepEqual(beforePipe.take('Confidential. Internal',false,0),[])
assert.deepEqual(beforePipe.take('Confidential. Internal | Value\n--- | ---\nSecret | 42\n\nVisible sentence.\n\n',false,0),['Visible sentence.'])
console.log('PASS provisional heading, pre-pipe GFM header and partial nested media never expose text')

const adjacent = newProseReader()
assert.deepEqual(adjacent.take('# Title\nVisible sentence.\n\n',false,0),['Title\nVisible sentence.'])
const adjacentFence = newProseReader()
assert.deepEqual(adjacentFence.take('Intro.\n```js\nsecret()\n```\nVisible sentence.\n\n',false,0),['Intro.\nVisible sentence.'])
console.log('PASS adjacent Markdown blocks drain through a committed outer boundary')

for (const inline of ['![cover](cover.png)', '[visible link](/public)']) {
  const mixed = newProseReader()
  const prefix = '[Read][SECRET] '+inline+'\n\n'
  assert.deepEqual(mixed.take(prefix,false,0),[])
  assert.deepEqual(mixed.take(prefix+'[SECRET]: /private',true),[inline.startsWith('!')?'Read':'Read visible link'])
}
console.log('PASS inline links and images cannot unmask unresolved reference IDs')

const volatileDefinition = newProseReader()
const volatilePrefix = "[Read][id`] SECRET ` [visible link](/public)\n\n[id`]: /private"
assert.deepEqual(volatileDefinition.take(volatilePrefix,false,0),[])
assert.ok(!volatileDefinition.take(volatilePrefix+' extra',true,200).join(' ').includes('SECRET'))
console.log('PASS uncommitted reference definitions cannot reclassify inline code')
