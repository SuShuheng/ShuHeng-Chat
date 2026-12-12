import type { Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { mathFromMarkdown } from 'mdast-util-math'
import { gfm } from 'micromark-extension-gfm'
import { math } from 'micromark-extension-llm-math'

const skipped = new Set(['code','inlineCode','image','imageReference','math','inlineMath',
  'definition','footnoteDefinition','footnoteReference','table','thematicBreak'])
const blocks = new Set(['heading','paragraph','listItem','blockquote'])
const mediaTags = /<(\/?)(script|style|pre|code|svg|audio|video|picture|iframe|object|canvas)\b[^>]*>/giu
const plain = (value: string) => value.replace(/\[citation:\d+\]/gu,'').replace(/https?:\/\/[^\s)<>]+/gu,'')
const normalize = (value: string) => value.replace(/[\t ]+/gu,' ').replace(/\n+/gu,'\n').trimStart()
const parse = (value: string) => fromMarkdown(value,{
  extensions: [gfm(),math({singleDollarTextMath:true})],
  mdastExtensions: [gfmFromMarkdown(),mathFromMarkdown()],
})

interface ExtractState { html: string[]; discardInlineImage: boolean }
const extract = (node: Nodes, state: ExtractState, source: string, from = 0): string => {
  const start = node.position?.start.offset ?? 0
  const end = node.position?.end.offset ?? start
  if (end <= from || skipped.has(node.type)) return ''
  if (node.type === 'html') {
    for (const match of node.value.matchAll(mediaTags)) {
      const tag = match[2]!.toLowerCase()
      if (match[1]) {
        const index = state.html.lastIndexOf(tag)
        if (index >= 0) state.html.length = index
      } else if (!match[0].endsWith('/>')) {
        state.html.push(tag)
      }
    }
    return ''
  }
  if (node.type === 'text') {
    if (state.html.length || state.discardInlineImage) return ''
    // If a provider revises earlier source, don't replay the spoken prefix.
    const value = start < from ? source.slice(from,end) : node.value
    const image = value.indexOf('![')
    if (image >= 0) state.discardInlineImage = true
    return plain(image >= 0 ? value.slice(0,image) : value)
  }
  if (node.type === 'break') return state.html.length?'':'\n'
  if ('children' in node) {
    if(blocks.has(node.type)) state.discardInlineImage=false
    const joined = node.children.map(child=>extract(child,state,source,from)).join('')
    return joined + (blocks.has(node.type)&&joined?'\n':'')
  }
  return ''
}

// An unresolved reference remains in text nodes until a later definition.
// Parsed inline links/images already have structured nodes, so one of them
// must not hide an unrelated unresolved label in the same paragraph.
function maybeUnresolvedReference(node: Nodes): boolean {
  if (skipped.has(node.type) || node.type==='html') return false
  if (node.type==='text') return /[\[\]]/u.test(node.value)
  return 'children' in node && node.children.some(maybeUnresolvedReference)
}

export const spokenProse = (source: string) =>
  normalize(extract(parse(source),{html:[],discardInlineImage:false},source))

const hasWords = (value: string) => /\p{L}|\p{N}/u.test(value)
const stableSeparator = /^\r?\n[\t ]*\r?\n/u
const splitText = (input: string) => {
  const chunks: string[]=[]
  let remaining=normalize(input).trim()
  while(remaining.length>400) {
    const within=remaining.slice(0,400)
    const whitespace=within.search(/\s\S*$/u)
    let split=whitespace>=240?whitespace+1:400
    if (/[\uD800-\uDBFF]/u.test(remaining[split-1]!)) split--
    if (hasWords(remaining.slice(0,split))) chunks.push(remaining.slice(0,split).trim())
    remaining=remaining.slice(split).trimStart()
  }
  if(hasWords(remaining)) chunks.push(remaining)
  return chunks
}

/** Read source spans only once. Markdown reclassification cannot move a spoken cursor. */
export const newProseReader = () => {
  let offset = 0
  let previous = ''
  let stableText = ''
  let state:ExtractState = {html:[],discardInlineImage:false}
  let lastScan = 0
  return {take(source: string,final: boolean,now=performance.now()): string[] {
    if (source===previous && !final) return []
    if (!final && lastScan && now-lastScan<120) return []
    lastScan=now
    // Stream builders append within a phase. If a provider rewrites already
    // spoken text, keep the source cursor rather than replaying its prefix.
    if (source.length < offset && !final) return []
    previous=source
    if (!final && !/\r?\n[\t ]*\r?\n/u.test(source.slice(offset))) return []
    let ast = parse(source)
    let committed = source
    // Reparse only the stable prefix. In particular, an unfinished reference
    // definition beyond the boundary can temporarily reinterpret earlier
    // backticks and expose what will ultimately be inline code.
    if (!final) {
      let end = -1
      for (let at=ast.children.length-1;at>=0;at--) {
        const offset=ast.children[at]?.position?.end.offset
        if(offset !== undefined && stableSeparator.test(source.slice(offset))) {
          end=offset
          break
        }
      }
      if (end<0) return []
      committed=source.slice(0,end)
      ast=parse(committed)
    }
    for (const node of ast.children) {
      const end = node.position?.end.offset ?? 0
      if(end<=offset) continue
      if (!final && maybeUnresolvedReference(node)) break
      stableText += extract(node,state,committed,offset)
      offset=end
    }
    const chunks = splitText(stableText)
    stableText=''
    return chunks
  }}
}
