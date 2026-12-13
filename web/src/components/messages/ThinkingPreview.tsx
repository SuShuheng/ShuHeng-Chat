import { memo, useLayoutEffect, useRef } from 'react'
import { SummaryMark, type SummaryRun } from './summaryMarkdown.js'

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined

const split = (text: string) => segmenter
  ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text)

type Glyph = {text:string; mark:number}
const equal = (a:Glyph|undefined,b:Glyph|undefined) => a?.text===b?.text && a?.mark===b?.mark
const grouped = (glyphs:Glyph[]) => {
  const result:SummaryRun[]=[]
  for(const g of glyphs){
    const prev=result.at(-1)
    if(prev?.mark===g.mark) prev.text+=g.text
    else result.push({...g})
  }
  return result
}
const liveTail = (value:string,runs?:SummaryRun[]) => {
  if (!runs) return split(value.slice(-512)).slice(-110).map(text=>({text,mark:0}))
  let tail:Glyph[]=[]
  for(let i=runs.length-1;i>=0&&tail.length<110;i--){
    const {text,mark}=runs[i]
    tail=split(text.slice(-512)).slice(-(110-tail.length)).map(text=>({text,mark})).concat(tail)
  }
  return tail
}
const mono='ui-monospace, SFMono-Regular, Consolas, monospace'
let measure: CanvasRenderingContext2D | null | undefined

// Fit the newest suffix to the header. Earlier portions never enter playback.
function fittedTail(chars: Glyph[], slot: HTMLElement) {
  const style = getComputedStyle(slot)
  const width = slot.clientWidth - 12
  if (measure === undefined) { measure = document.createElement('canvas').getContext('2d') }
  const ctx = measure
  const spacing = parseFloat(style.letterSpacing) || 0
  let low = Math.min(1, chars.length)
  let high = chars.length
  while (low < high) {
    const length = Math.ceil((low + high) / 2)
    const pixels = ctx ? grouped(chars.slice(-length)).reduce((width,{text,mark})=>{
      ctx.font=[mark&SummaryMark.Emphasis?'italic':style.fontStyle,mark&SummaryMark.Strong?'700':style.fontWeight,
        style.fontSize,mark&SummaryMark.Code?mono:style.fontFamily].join(' ')
      return width + ctx.measureText(text).width
    },0) : length * parseFloat(style.fontSize)
    if (pixels + length * spacing > width) { high = length - 1 }
    else { low = length }
  }
  const start = chars.length - low
  // Avoid starting mid-word when the cutoff leaves almost the same text.
  const boundary = chars.slice(start, start + Math.floor(low / 4)).findIndex(c => /\s/u.test(c.text))
  return chars.slice(start > 0 && boundary >= 0 ? start + boundary + 1 : start)
}

type Props = { text: string; loop: boolean; active: boolean; leading?: boolean; className: string; runs?:SummaryRun[] }

/** Update only this text node, not the entire chat or Markdown tree. A delta
 * replaces the target of the existing clock, not the clock itself. */
export const ThinkingPreview = memo(function ThinkingPreview({ text, loop, active, leading, className, runs }: Props) {
  const output = useRef<HTMLElement>(null)
  const update = useRef<((value: string, marked?:SummaryRun[]) => void) | undefined>(undefined)
  const animated = active || loop
  const fit = loop || leading
  useLayoutEffect(() => {
    const node = output.current
    // The empty bdi itself has no height until the first frame is
    // painted. Measure the stable header, not the animated glyphs.
    const slot = node?.closest('button')
    const preview = node?.parentElement
    if (!node || !slot || !preview || (!animated && !fit)) { return }
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const chat = node.closest('[data-layout-pane="chat"]')
    const bounds = slot.getBoundingClientRect()
    let visible = bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight
    let paused = true
    let current = ''
    let currentRuns:SummaryRun[]|undefined
    let tail:Glyph[]=[]
    let chars:Glyph[]=[]
    let cursor = 0
    let holding = false
    let timer: ReturnType<typeof setTimeout> | undefined

    let disposed = false
    const cancel = () => {
      clearTimeout(timer)
      timer = undefined
      holding = false
    }
    const draw = () => {
      const visibleChars=chars.slice(0,cursor)
      if(!visibleChars.some(g=>g.mark)) node.textContent=visibleChars.map(g=>g.text).join('')
      else {
        const fragment=document.createDocumentFragment()
        for(const {text,mark} of grouped(visibleChars)) {
          let part:Node=document.createTextNode(text)
          for(const [bit,tag] of [[SummaryMark.Strong,'strong'],[SummaryMark.Emphasis,'em'],[SummaryMark.Code,'code'],[SummaryMark.Strike,'s'],[SummaryMark.Link,'u']] as const){
            if(!(mark&bit)) continue
            const wrap=document.createElement(tag)
            wrap.append(part)
            part=wrap
          }
          fragment.append(part)
        }
        node.replaceChildren(fragment)
      }
      if (!animated || paused || !chars.length || timer !== undefined) { return }
      holding = cursor === chars.length
      if (holding && (!loop || (cursor === 1 && chars[0]?.text === current))) { return }
      timer = setTimeout(() => {
        timer = undefined
        if (holding) {
          cursor = 1
        } else {
          cursor = Math.min(cursor + 1, chars.length)
        }
        draw()
      }, holding ? 1100 : loop ? 58 : 38)
    }
    update.current = (value,marked) => {
      if (current === value && currentRuns===marked) { return }
      current = value
      currentRuns=marked
      tail=liveTail(value,marked)
      const next = fit ? fittedTail(tail, preview) : tail
      if (holding) { cancel() }
      // Keep up with streaming without queuing old deltas. Only the current
      // fitted suffix is replayed once the stream pauses.
      let common = 0
      while (common < cursor && common < next.length && equal(chars[common],next[common])) { common++ }
      cursor = paused || !animated ? next.length : Math.min(next.length, Math.max(1, common, next.length - 8))
      chars = next
      draw()
    }
    const sync = () => {
      if (disposed) { return }
      const stop = motion.matches || document.hidden || !visible || chat?.getAttribute('aria-hidden') === 'true'
      if (paused === stop) { return }
      paused = stop
      cancel()
      if (fit && current) { chars = fittedTail(tail, preview) }
      cursor = !paused && loop ? Math.min(1, chars.length) : chars.length
      draw()
    }
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    sync()
    intersection.observe(slot)
    // A rotation, page zoom, or a wider timer label can change the
    // available width without changing the actual summary.
    const resize = fit ? new ResizeObserver(() => {
      if (disposed || !current) { return }
      const next = fittedTail(tail, preview)
      if (next.length===chars.length && next.every((g,i)=>equal(g,chars[i]))) { return }
      cancel()
      chars = next
      cursor = chars.length
      draw()
    }) : undefined
    resize?.observe(preview)
    const route = new MutationObserver(sync)
    if (chat) { route.observe(chat, {attributes:true, attributeFilter:['aria-hidden']}) }
    motion.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      disposed = true
      cancel()
      intersection.disconnect()
      route.disconnect()
      resize?.disconnect()
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
      update.current = undefined
    }
  }, [animated, loop, fit])
  useLayoutEffect(() => {
    if (update.current) { update.current(text,runs) }
    else if (output.current) { output.current.textContent = text }
  }, [animated, loop, fit, text, runs])

  return <span className={className} title={text} role="group" aria-label={text}
    data-response-public-status={loop || undefined} data-testid={!loop ? 'turn-thought-preview' : undefined}>
    <bdi aria-hidden="true" ref={output} />
  </span>
})
