import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
const dir=process.argv[2]
const {buildImageHistorySources,imageSourceMetadata,locateImageReference,exactHistoryImageReference}=
  await import(pathToFileURL(join(dir,'services/chat/imageHistorySources.js')))
const {resolveImageCall,classifyImageIntent,requestedAgentImages,agentImageCount}=
  await import(pathToFileURL(join(dir,'services/chat/imageJobs.js')))
for(const prompt of ['编辑这张账单','编辑一下报告','基于下面的数据生成总结','基于天气数据生成报告','生成一张 Excel 表格','创建一张数据库表',
  '制作一个动画 SVG','制作一个 SVG 动图','请写提示词：生成一张图片','不要生图，解释一下如何画一张图']){
  assert.deepEqual(requestedAgentImages(prompt),[],prompt)
}
for(const prompt of ['请生成一张蓝色示意图，再制作一个网页。','画一只小猫','请制作一张海报','generate a blue image']){
  assert.deepEqual(requestedAgentImages(prompt),['generate'],prompt)
}
assert.deepEqual(requestedAgentImages('生成一张图片，然后编辑这张图'),['generate','edit'])
assert.equal(agentImageCount('生成一张图片',0),1)
assert.equal(agentImageCount('生成两张图片，然后编辑这张图',0),2)
assert.equal(agentImageCount('生成两张图片，然后编辑这张图',1),1)
assert.equal(agentImageCount('生成插画',0),1)
assert.equal(agentImageCount('生成8张插画',0),8)
assert.equal(agentImageCount('generate two images',0),2)
const raster='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII='
const asset={dataUrl:raster,width:768,height:1024}
const query=(id,content='',files=[])=>({id,content,role:'user',files,createdAt:0})
const art=(id,prompt,images=[asset],source)=>({id,role:'assistant',createdAt:0,imageJob:{
  state:'complete',request:{prompt,model:'codex/gpt-image-2',n:images.length,source},images,
}})
const file=(id,name)=>({id,name,isImage:true,mimeType:'image/png',size:10,serverId:null})
const history=[
  query('a','这轮有一个带名字的上传附件',[file('first','flower.png')]),
  art('a1','生成了一张有红色背景的小猫'),art('a2','生成了一张有蓝色背景的小狗'),
  query('b'),art('b1','用户的 original landscape，带绿色草原',[asset],raster),
  ...Array.from({length:55},(_,i)=>[query('later-'+i),art('later-image-'+i,'一张主题未知的后续图片 '+i)]).flat(),
  query('last-blank'),
]
const loaded=[]
const user=query('current')
let sources=buildImageHistorySources(history,user,async id=>{loaded.push(id)})
assert.equal(sources.length,59)
assert.deepEqual(sources.slice(0,4).map(s=>[s.index,s.round,s.position,s.kind]),[
  [1,1,1,'uploaded'],[2,1,2,'generated'],[3,1,3,'generated'],[4,2,1,'edited'],
])
assert.equal(exactHistoryImageReference('第 12 张',sources)?.index,12)
assert.equal(exactHistoryImageReference('第十二張',sources)?.index,12)
assert.equal(exactHistoryImageReference('倒數第十二張',sources)?.index,48)
assert.equal(exactHistoryImageReference('第 2 轮第 1 张',sources)?.index,4)
assert.equal(exactHistoryImageReference('round 2, image 1',sources)?.index,4)
assert.equal(exactHistoryImageReference('Edit image #12',sources)?.index,12)
assert.equal(exactHistoryImageReference('上一轮第1张',sources),undefined)
assert.equal(exactHistoryImageReference('上一张图',sources)?.index,59)
assert.equal(exactHistoryImageReference('最近 编辑的 一张',sources)?.index,4)
assert.equal(exactHistoryImageReference('the uploaded flower.png',sources)?.index,1)
assert.equal(locateImageReference('把上一轮的图片改一下',sources,59),undefined)
assert.equal(locateImageReference('把那张图变成蓝色',sources,2),undefined)
assert.equal(locateImageReference('把红色背景那张改成粉色',sources,2,'红色背景那张')?.index,2)
assert.equal(locateImageReference('把红色背景那张改成粉色',sources,3,'红色背景那张'),undefined)
assert.equal(locateImageReference('把红色背景那张改成粉色',sources,2,'红背景'),undefined)
assert.equal(locateImageReference('把红色背景那张和蓝色背景那张融合',sources,2),undefined)
assert.equal(locateImageReference('把不存在的颜色那张改成粉色',sources,2),undefined)
assert.equal(locateImageReference('第 500 张',sources,1),undefined)
assert.equal(locateImageReference('把第 2 张和第 3 张合并成一张',sources,2),undefined)
assert.equal(locateImageReference('把第 2 张改成红色',sources,1)?.index,2)
assert.equal(classifyImageIntent('把倒数第12张改成灰色'), 'edit')
assert.equal(classifyImageIntent('把红色背景那张改成紫色'), 'edit')
assert.equal(classifyImageIntent('如何编辑第12张？'), undefined)
const metadata=imageSourceMetadata(sources,'把第2张改成彩色')
const selected=JSON.parse(metadata.split('Metadata: ')[1])
assert(selected.some(x=>x.index===2))
assert(selected.length<=32&&metadata.length<4900)
assert(selected.every((item,i)=>i===0||item.index>=selected[i-1].index))
assert(!metadata.includes('base64'))
assert.equal(loaded.length,0)
await exactHistoryImageReference('flower.png',sources).get()
assert.deepEqual(loaded,['first'])
const settings={provider:'magpie',model:'codex/gpt-image-2'}
let resolved=await resolveImageCall({action:'edit',prompt:'recolor old image',source:3},'把第十二张改成灰色','edit',sources,settings)
assert.equal(resolved.sourceIndex,12)
assert.equal(resolved.request.source,raster)
assert.equal(resolved.request.size,'768x1024')
resolved=await resolveImageCall({action:'generate',prompt:'new based on older output',source:59},'参考第2张重新画一张','generate',sources,settings)
assert.equal(resolved.sourceIndex,2)
assert.equal(resolved.request.source,raster)
assert.equal((await resolveImageCall({action:'edit',prompt:'ambiguous',source:3},'把那张图变成蓝色','edit',sources,settings)).error,'choose-source')
assert.equal((await resolveImageCall({action:'edit',prompt:'not local',source:1},'改 flower.png','edit',sources,settings)).error,'choose-source')
const current=query('with-current','本轮上传了新参考图',[file('new','current.png'),file('new2','reference.png')])
sources=buildImageHistorySources(history,current,async()=>undefined)
assert.equal(exactHistoryImageReference('这次上传的第2张',sources)?.index,61)
assert.equal(exactHistoryImageReference('最新上传的图',sources)?.index,61)
assert.equal(locateImageReference('这次上传的图',sources,61),undefined)
const dup=buildImageHistorySources([...history,query('dup'),art('duplicate','也是有红色背景的小猫')],user,async()=>undefined)
assert.equal(locateImageReference('把红色背景那张改成粉色',dup,2),undefined)
const stickerSources=buildImageHistorySources([query('sticker'),art('original','九宫格贴纸'),
  query('remove'),art('blank','移除中下方贴纸',[asset],raster)],user,async()=>undefined)
const followup='帮我给中下的位置补充一个新的贴纸吧，要一个高冷傲娇的表情'
assert.equal(locateImageReference(followup,stickerSources,2)?.messageId,'blank')
assert.equal(locateImageReference(followup,stickerSources,1),undefined)
assert.equal(locateImageReference('把那张图变成蓝色',stickerSources,2),undefined)
const suspicious=buildImageHistorySources([query('s'),art('unsafe','Bad '+raster+' and https://example.invalid/source')],user,async()=>undefined)
const safe=imageSourceMetadata(suspicious,'改第1张')
assert(!safe.includes('data:image')&&!safe.includes('https://'))
console.log('PASS global visible-branch image lookup, prior rounds, ordinals, relative/latest, names, descriptive ambiguity, labels and limits')
