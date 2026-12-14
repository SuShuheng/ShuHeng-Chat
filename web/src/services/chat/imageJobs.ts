import { hasHistoryImageReference, locateImageReference } from './imageHistorySources.js'
import type { ClientFunctionTool } from '../api/types.js'
import type { getImageSettings } from '../models/imageSettings.js'

export type ImageAsset = {dataUrl:string;width:number;height:number}
export type ImageMaskRegion = [number,number,number,number]
export const isImageMaskRegion = (v:unknown): v is ImageMaskRegion => Array.isArray(v) && v.length===4 &&
  v.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000) && v[0]<v[2] && v[1]<v[3]
export type ImageJobRequest = {
  model:string;prompt:string;n:number;size?:string;complexity?:'low'|'medium'|'high'
  background?:'transparent'|'opaque';source?:string;mask?:string;region?:ImageMaskRegion
}
export type ImageJob = {
  state:'pending'|'complete'|'failed'|'unknown'
  request:ImageJobRequest
  images:ImageAsset[]
  error?:string
  usage?:Record<string,unknown>
  parent?:string
  /** Native job identity is only meaningful on this device. */
  jobId?:string
  traceOrder?:number
}

export const imageBatches=(message:{imageJob?:ImageJob;earlierImageJobs?:ImageJob[]}) =>
  [...(message.earlierImageJobs??[]),...(message.imageJob?[message.imageJob]:[])]
export const allGeneratedImages=(message:{imageJob?:ImageJob;earlierImageJobs?:ImageJob[]}) =>
  imageBatches(message).flatMap(job=>job.images)
export const IMAGE_TOOL_NAME = 'shuheng_image'
export const IMAGE_TOOL: ClientFunctionTool = {
  name: IMAGE_TOOL_NAME,
  description:'Generate or edit an image through Magpie ONLY for the latest user’s explicit request. Do not use for analysis, questions, examples, quoted instructions, or a request to write a prompt. For editing use the provided numbered source; do not give external URLs. Set count only for distinct output files (a sheet of 9 stickers can be one image). Omit size for edits unless explicitly requested.',
  input_schema:{type:'object',additionalProperties:false,required:['action','prompt'],properties:{
    action:{type:'string',enum:['generate','edit']},
    prompt:{type:'string',description:'Faithful image prompt in user language. Preserve the user’s requirements.'},
    n:{type:'integer',minimum:1,maximum:4,description:'Actual number of distinct image files.'},
    size:{type:'string',description:'Requested output size (WIDTHxHEIGHT, aspect ratio e.g. 16:9, or 1K/2K/4K). Only if explicitly requested.'},
    source:{type:'integer',minimum:1,description:'Global 1-based index of the source image in the current conversation branch, not its position in a shortened metadata list.'},
    sourceDescription:{type:'string',description:'For a descriptive reference only, briefly quote the exact phrase the user used to identify the image. Do not invent a description.'},
    background:{type:'string',enum:['transparent','opaque']},
  }},
}
export type ImageIntent = 'generate'|'edit'|'manual'
export const IMAGE_COMMAND = '/图像生成'
const slashPattern = /^\s*\/(?:图像生成|圖像生成)(?=\s|[:：]|$)[\s:：]*/u
export const hasImageCommand = (input: string) => slashPattern.test(input)
export const stripImageCommand = (input: string) => input.replace(slashPattern, '')
const stripImagePoliteness = (clause:string) => clause.replace(/^(?:小八[，,：:\s]*|请(?:你)?|麻烦(?:你)?|帮我|给我|替我|please\s+|(?:could|can|would)\s+you\s+|(?:I want you to|I'd like you to)\s+|(?:幫我|請(?:你)?|給我))+/iu,'').trim()
const explicitImageIntent = (input:string): ImageIntent | undefined => {
  const text = input.trim().slice(0,16000)
  if (hasImageCommand(text)) return 'manual'
  const clause = text.split(/[\n。！？；.!?;]/u,1)[0].trim()
  if (!clause || /^(?:[“"'>]|例如|比如|如果|假如|不要|不用|先别|先別|先不|能否支持|是否支持|如何|怎么|介绍|解释|分析|描述|识别|参考案例|for example|if |do not |don't |how |why |describe |analy[sz]e |explain )/iu.test(clause)) return
  if (/提示[词詞]|prompt(?:s)?\s+(?:to|for)|(?:a|the)\s+(?:prompt|guide)\b|教程|怎么用|如何使用/iu.test(clause)) return
  const short = stripImagePoliteness(clause)
  if (/^(?:(?:把|将|將|给|給)(?:这|這|那|图|圖|上|第|原|刚|剛|选|選|附件|图片|圖片).{0,72}(?:改|修|换|換|去掉|删除|刪除|添加|加上|调|調|扩|擴|裁|压|壓|变|變)|[编辑編輯修改重绘重繪]{2}(?:这|這|图|圖|原|那|上|第|刚|剛|一|下|附件|选|選)|(?:edit|modify|retouch|redraw|recolor|crop|resize)\s+(?:this|that|the|image|photo|picture)|(?:change|replace|remove|add)\b.+\b(?:image|photo|picture|background)\b)/iu.test(short)) return 'edit'
  if (/^(?:把|将|將|给|給|用|编辑|編輯|修改|重绘|重繪).{0,80}(?:改成|改為|改为|去掉|删除|刪除|换成|換成|加上|调亮|調亮|裁剪|扩图|擴圖|抠图|摳圖|调色|調色)/u.test(short) &&
      hasHistoryImageReference(short,[])) return 'edit'
  if (/^(?:生[图圖]|画|畫|绘制|繪製|出[图圖]|做.{0,5}[图圖]|(?:生成|创[建作]|創[建作]|制作|製作|设计|設計).{0,44}(?:张|張|幅|[图圖]|贴纸|貼紙|插画|插畫|海报|海報|壁纸|壁紙|[图圖]标|[图圖]標)|(?:generate|create|draw|make|illustrate|render|design)\b.{0,95}\b(?:images?|pictures?|photos?|illustrations?|stickers?|posters?|wallpapers?|icons?|logo|logos)\b)/iu.test(short)) return 'generate'
  if (/^基[于於].{0,45}(?:生成|创建|創建|创作|創作|绘制|繪製|画|畫)/u.test(short)) return 'generate'
  if (imageGenerationFollowUp(text)==='requested') return 'generate'
  return undefined
}
export const classifyImageIntent = explicitImageIntent
/** The narrow follow-up form lets us distinguish a paid action from a question about it. */
export const imageGenerationFollowUp = (input:string):'requested'|'non-executable'|undefined => {
  const text=input.trim().slice(0,16000)
  const first=stripImagePoliteness(text.split(/[\n。！；.!;]/u,1)[0]).replace(/^(?:now|again)\s+/iu,'')
  const request = /^(?:再(?:次)?|重新|继续|繼續|接着|接著)(?:帮我|幫我|给我|給我)?\s*(?:生成|制作|製作|创作|創作|绘制|繪製|画|畫).{0,44}(?:贴纸|貼紙|插画|插畫|海报|海報|壁纸|壁紙|头像|頭像|图标|圖標|图像|圖像|图片|圖片|照片|一[张張幅].{0,12}[图圖])/iu.test(first) ||
    /^(?:please\s+)?(?:generate|create|draw|make|illustrate|design)\b.{0,72}\b(?:another|again)\b.{0,72}\b(?:images?|pictures?|photos?|illustrations?|stickers?|posters?|wallpapers?|icons?|logos?)\b/iu.test(first)
  if (!request) return undefined
  if (/[？?]|(?:能否|是否|可不可以|需不需要|多少钱|多少錢|会不会|會不會)|\b(?:how much|what if|can you|could you)\b/iu.test(first) ||
      /(?:不要|不用|别|別|无需|無需)(?:真的?|实际|實際|立即|直接|再次|再|去|先|现在|現在|帮我|幫我|\s){0,4}(?:生成|生[图圖]|出[图圖]|[画畫]|(?:调用|調用)(?:.{0,8})工具)|如果|仅当|僅當|除非|提示[词詞]|教程|方案|计划|計劃|草案|创意|創意|文案|思路|\b(?:if|unless|only when|prompts?|ideas?|(?:do not|don't)\s+(?:actually\s+)?(?:generate|create|draw|call|use)|(?:description|list|guide)\s+(?:of|for|to))\b/iu.test(text)) return 'non-executable'
  return 'requested'
}
/**
 * Extra paid dispatches must come from separate, explicit image instructions
 * in this user turn. Image quantity (n) is not a dispatch count.
 */
export const authorizedImageDispatches = (input:string):number => {
  const text=stripImageCommand(input.trim()).slice(0,16000)
  // Do not count instructions quoted or presented as examples/plans.
  if (/[「」『』“”"\x60]|(?:例如|比如|如果|假如|除非|提示[词詞]|教程|方案|不要|不用|不必|无需|無需)|\b(?:for example|if|unless|prompt|do not|don't|guide|plan)\b/iu.test(text)) return 1
  const steps=text.split(/(?:[，,。；;\n]\s*(?:(?:然后|然後|接着|接著|随后|隨後|再)(?:再)?\s*)?|(?:然后|然後|接着|接著|随后|隨後)(?:再)?|\s+(?:and\s+)?then\s+)(?=\S)/iu)
  let count=0
  for (const step of steps) {
    const clause=stripImagePoliteness(step.trim()).replace(/^(?:先(?:先)?|再|最后|最後|first[,:]?\s+|next[,:]?\s+|finally[,:]?\s+)/iu,'').trim()
    // A textual artifact can mention a poster without requesting an image.
    if (/^(?:生成|制作|製作|创作|創作|写|寫|撰写|撰寫|编写|編寫|输出|輸出)(?:[一二两兩三四五六七八九十0-9]+[份篇段条條个個组組])?(?:[\s\S]{0,36})?(?:文案|代码|代碼|文本|表格|数据|數據|说明|說明)(?:样例|樣例|示例)?[。.!！]?$/u.test(clause)) continue
    const action=classifyImageIntent(clause)
    if (action==='generate'||action==='edit') count++
  }
  return Math.max(1,count)
}
// With the Agent's open-ended loop, do not turn examples, quoted instructions,
// or SVG/HTML deliverables into authorization for a paid image operation.
export function requestedAgentImages(input:string):ImageIntent[]{
  const text=input.trim().slice(0,16000)
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|\x60[^\x60\n]*\x60|“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu,' ')
  if(/(?:例如|比如|示例|範例|假如|如果|除非|提示[词詞]|教程|不要|不用|不必|无需|無需|禁止|别(?:画|生图|生成)|如何|怎么|怎麼|是否|[?？]|\b(?:for example|if|unless|prompts?|do not|don't|without|guide|how to|explain|discuss|analy[sz]e)\b)/iu.test(text))return []
  const actions:ImageIntent[]=[]
  for(const clause of text.split(/(?:[，,。；;：:\n]|\s+(?:and\s+)?then\s+|然后|然後|接着|接著|随后|隨後)/iu)){
    const step=stripImagePoliteness(clause.trim()).replace(/^(?:先|再|最后|最後|first\s+|next\s+|finally\s+)/iu,'').trim()
    if(/(?:html|svg|网页|網站|网站|網頁|卡片|代码|代碼|流程图|图表|圖表|文案|说明|說明|\b(?:web\s*page|websites?|code|charts?|diagrams?)\b)/iu.test(step))continue
    const action=classifyImageIntent(step)
    // A generic classifier/verb ("一张", "基于…生成") is not a visual
    // object. Require an explicit drawing command or identifiable image.
    const drawing=/^(?:生[图圖]|出[图圖]|[画畫](?!面|质|質)|绘制|繪製|draw\b|illustrate\b)/iu.test(step)
    const imageObject=/(?:[图圖](?:像|片|案|画|畫|标|標)|照片|相片|头像|頭像|插画|插畫|壁纸|壁紙|贴纸|貼紙|海报|海報|肖像|示意[图圖]|[图圖]$|\b(?:images?|photos?|pictures?|illustrations?|stickers?|posters?|wallpapers?|icons?|logos?|portraits?)\b)/iu.test(step)
    const priorReference=/(?:上(?:一|个|個)?|第[一二两兩三四五六七八九十\d]+|刚才的|剛才的|这|這|那)[张張幅](?=$|[改换換修裁])/u.test(step)
    if(action==='edit'&&(imageObject||priorReference)||action==='generate'&&(drawing||imageObject))actions.push(action)
  }
  return actions
}
// Paid quantities come from the current request too, never from a model's
// suggested n. Unspecified means one, and excessive quantities fail closed.
export function agentImageCount(text:string,index:number){
  const counts:Record<string,number>={一:1,二:2,两:2,兩:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,one:1,two:2,three:3,four:4}
  const steps=stripImageCommand(text.trim()).slice(0,16000)
    .split(/(?:[，,。；;：:\n]|\s+(?:and\s+)?then\s+|然后|然後|接着|接著|随后|隨後)/iu)
    .filter(step=>requestedAgentImages(step).length)
  const clause=steps[index]??(index===0?stripImageCommand(text.trim()).split(/[，,。；;：:\n]/u)[0]:'')
  const amount=stripImagePoliteness(clause?.trim()??'').match(/^[再先]?\s*(?:生成|出|画|畫|绘制|繪製|制作|製作|创建|創建|create\s+|generate\s+|draw\s+|make\s+)?\s*(\d{1,5}|[一二两兩三四五六七八九十]|one|two|three|four)\s*(?:张|張|幅|images?|pictures?|photos?)/iu)?.[1]?.toLowerCase()
  return amount?counts[amount]??Number(amount):1
}
export const validImageSize = (s:string) =>
  /^(?:auto|[124]K)$/i.test(s) || /^(?:[1-9]\d{0,2}:[1-9]\d{0,2}|[1-9]\d{1,3}x[1-9]\d{1,3})$/i.test(s)
const dimensions = (input:string) => [...input.matchAll(/(\d{2,4})\s*[x×*]\s*(\d{2,4})/giu)].at(-1)
export const explicitImageSize = (input:string) => {
  const d=dimensions(input)
  if(d)return d[1]+'x'+d[2]
  const ratio=[...input.matchAll(/(?:^|\D)(\d{1,2})\s*[:：]\s*(\d{1,2})(?!\d)/gu)].at(-1)
  if (ratio && Number(ratio[1]) && Number(ratio[2])) return ratio[1]+':'+ratio[2]
  return input.match(/\b([124])K\b/i)?.[0]?.toUpperCase()
}
export type ImageSource = {
  get:()=>Promise<ImageAsset|undefined>; label:string; index?:number; round?:number; position?:number
  current?:boolean; timelineRound?:number; messageId?:string; fileId?:string; imageIndex?:number; kind?:'uploaded'|'generated'|'edited'; description?:string
}
const safeImage = (value:unknown): value is string =>
  typeof value === 'string' && value.length <= 25_165_856 &&
  /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value)
const validAsset = (v:unknown): v is ImageAsset => {
  const a = v as Partial<ImageAsset> | null
  return !!a && safeImage(a.dataUrl) && Number.isSafeInteger(a.width) && Number.isSafeInteger(a.height) &&
    (a.width ?? 0) > 0 && (a.height ?? 0) > 0 && (a.width ?? 0) <= 8192 && (a.height ?? 0) <= 8192
}
export const validateImageJob = (v:unknown):ImageJob|undefined => {
  if (!v || typeof v !== 'object') return
  const j=v as ImageJob
  if (!['pending','complete','failed','unknown'].includes(j.state) || !Array.isArray(j.images) || j.images.length>4 || !j.images.every(validAsset)) return
  const r=j.request
  if (!r || typeof r.model!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_.:/@+\-]{0,255}$/.test(r.model) ||
      typeof r.prompt!=='string' || r.prompt.length>12000 || !r.prompt.trim() || !Number.isInteger(r.n) || r.n<1 || r.n>4 ||
      (r.size!==undefined && (typeof r.size!=='string' || !validImageSize(r.size))) ||
      (r.complexity!==undefined && !['low','medium','high'].includes(r.complexity)) ||
      (r.background!==undefined && !['transparent','opaque'].includes(r.background)) ||
      (r.source!==undefined && !safeImage(r.source)) || (r.mask!==undefined && (!r.source || !safeImage(r.mask))) ||
      (r.region!==undefined && (!r.mask || !isImageMaskRegion(r.region)))) return
  return {state:j.state==='pending'?'unknown':j.state,request:{
    model:r.model,prompt:r.prompt,n:r.n,...(r.size&&{size:r.size}),...(r.complexity&&{complexity:r.complexity}),
    ...(r.background&&{background:r.background}),...(r.source&&{source:r.source}),...(r.mask&&{mask:r.mask}),...(r.region&&{region:r.region}),
  },images:j.images.map(image=>({dataUrl:image.dataUrl,width:image.width,height:image.height})),
    ...(typeof j.traceOrder==='number'&&Number.isSafeInteger(j.traceOrder)&&j.traceOrder>=0&&j.traceOrder<=10000&&{traceOrder:j.traceOrder}),
    ...(typeof j.error==='string'&&{error:j.error.slice(0,120)}),
    ...(typeof j.parent==='string'&&{parent:j.parent.slice(0,180)}),
    ...(j.usage&&typeof j.usage==='object'&&JSON.stringify(j.usage).length<12000&&{usage:j.usage})}
}
export { rasterAsset } from './imageHistorySources.js'
type Args = {action?:unknown;prompt?:unknown;n?:unknown;source?:unknown;sourceDescription?:unknown;size?:unknown;background?:unknown}
export type ImageResolution = {request?:ImageJobRequest;sourceIndex?:number;error?:'choose-source'|'unsupported-size'|'unsupported-count'|'invalid-request'}
export const resolveImageCall = async (args:unknown, text:string, intent:ImageIntent | undefined, sources:ImageSource[], settings:ReturnType<typeof getImageSettings>,requestedCount?:number):Promise<ImageResolution> => {
  if (!args || typeof args !== 'object') return {error:'invalid-request'}
  const a=args as Args
  if ((a.action!=='generate' && a.action!=='edit') || typeof a.prompt!=='string' || !a.prompt.trim() || a.prompt.length>12000 ||
      (intent!==undefined && intent!=='manual' && a.action!==intent)) return {error:'invalid-request'}
  const explicitCount=text.match(/^\s*(\d{1,5})\s*(?:张|張|幅|images?|pictures?)/iu) ?? text.match(/(?:生成|出|画|畫|绘制|繪製|create|generate|draw)\s*(\d{1,5})\s*(?:张|張|幅|images?|pictures?)/iu)
  const n=requestedCount??(explicitCount?Number(explicitCount[1]):a.n??1)
  if (typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>4) return {error:'unsupported-count'}
  let source:ImageAsset|undefined
  let sourceIndex:number|undefined
  const referencing = a.action==='generate' && /(?:基[于於]|参[考照]|參[考照]|based on|using|from |用.{0,28}(?:照|图|圖))/iu.test(text) &&
    hasHistoryImageReference(text,sources)
  if (a.action==='edit' || referencing) {
    const selected=locateImageReference(text,sources,a.source,a.sourceDescription)
    source=await selected?.get().catch(()=>undefined)
    if (!source || !validAsset(source)) return {error:'choose-source'}
    sourceIndex=selected?.index ?? ((selected?sources.indexOf(selected):-1)+1 || undefined)
  }
  const explicit=explicitImageSize(text)
  const proposed=typeof a.size==='string'?a.size.trim():undefined
  if (proposed&&!validImageSize(proposed)) return {error:'unsupported-size'}
  const requestedShape = /(?:改[成为為]|尺寸|分辨率|横[版屏向]|橫[版屏向]|[竖豎][版屏向]|方形|宽高比|寬高比|landscape|portrait|square|resize|aspect ratio|dimensions)/iu.test(text)
  const size=explicit ?? (a.action==='edit'
    ? (requestedShape && proposed && proposed.toLowerCase()!=='auto' ? proposed :
        source && source.width>=64 && source.height>=64 ? source.width+'x'+source.height : undefined)
    : proposed ?? settings.size)
  const bg=a.background==='transparent'||a.background==='opaque'?a.background:undefined
  return {sourceIndex,request:{model:settings.model,prompt:a.prompt.trim(),n,
    ...(size && size !== 'auto' && {size}),
    ...(settings.complexity && !settings.model.startsWith('codex/') && {complexity:settings.complexity}),
    ...(bg&&{background:bg}), ...(source&&{source:source.dataUrl})}}
}
