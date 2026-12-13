import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'

export const SummaryMark = { Strong:1, Emphasis:2, Code:4, Strike:8, Link:16 } as const
export type SummaryRun = { text:string; mark:number }
export type SummaryMarkdown = { text:string; runs:SummaryRun[] }
const options = { extensions:[gfm()], mdastExtensions:[gfmFromMarkdown()] }

// This status line is inside a button: present only text and inert inline
// formatting. Never render HTML, activate URLs, or load images from summaries.
export function readSummaryMarkdown(input:string):SummaryMarkdown {
  if(!/[*_~\x60\[\]<>#\n]|^\s*(?:[-+]|\d+[.)])\s/u.test(input)) {
    const text=input.replace(/\s+/gu,' ').trim()
    return {text,runs:[{text,mark:0}]}
  }
  const runs:SummaryRun[] = []
  let separator = false
  const add = (value:string,mark:number) => {
    const text = value.replace(/\s+/gu,' ')
    if(!text) return
    if(separator && runs.length) runs.push({text:' · ',mark:0})
    separator=false
    const tail=runs.at(-1)
    if(tail?.mark===mark) tail.text+=text
    else runs.push({text,mark})
  }
  const walk = (node:ReturnType<typeof fromMarkdown> | {type:string; children?:unknown[]; value?:unknown; alt?:unknown}, mark=0, depth=0) => {
    if(depth>64) return
    switch(node.type) {
      case 'strong': case 'heading': mark|=SummaryMark.Strong; break
      case 'emphasis': mark|=SummaryMark.Emphasis; break
      case 'inlineCode': if(typeof node.value==='string') add(node.value,mark|SummaryMark.Code); return
      case 'delete': mark|=SummaryMark.Strike; break
      case 'link': case 'linkReference': mark|=SummaryMark.Link; break
      case 'image': case 'imageReference': if(typeof node.alt==='string') add(node.alt,mark); return
      case 'text': if(typeof node.value==='string') add(node.value,mark); return
      case 'break': separator=true; return
      case 'html': case 'code': case 'thematicBreak': case 'definition': return
    }
    if('children' in node) for(const child of node.children??[]) {
      if(child && typeof child==='object' && 'type' in child && typeof child.type==='string') {
        walk(child as Parameters<typeof walk>[0],mark,depth+1)
      }
    }
    if(['paragraph','heading','listItem','blockquote','tableCell','tableRow'].includes(node.type)) separator=true
  }
  walk(fromMarkdown(input,options))
  return {text:runs.map(run=>run.text).join('').trim(),runs}
}
