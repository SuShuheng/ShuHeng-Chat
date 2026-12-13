import { memo, useLayoutEffect, useRef } from 'react'

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined

const split = (text: string) => segmenter
  ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text)

const liveTail = (value: string) => split(value.slice(-512)).slice(-110)
let measure: CanvasRenderingContext2D | null | undefined

// Fit the newest suffix to the header. Earlier portions never enter playback.
function fittedTail(text: string, slot: HTMLElement) {
  const chars = liveTail(text)
  const style = getComputedStyle(slot)
  const width = slot.clientWidth - 12
  if (measure === undefined) { measure = document.createElement('canvas').getContext('2d') }
  const ctx = measure
  if (ctx) { ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ') }
  const spacing = parseFloat(style.letterSpacing) || 0
  let low = Math.min(1, chars.length)
  let high = chars.length
  while (low < high) {
    const length = Math.ceil((low + high) / 2)
    const line = chars.slice(-length).join('')
    const pixels = ctx?.measureText(line).width ?? length * parseFloat(style.fontSize)
    if (pixels + length * spacing > width) { high = length - 1 }
    else { low = length }
  }
  const start = chars.length - low
  // Avoid starting mid-word when the cutoff leaves almost the same text.
  const boundary = chars.slice(start, start + Math.floor(low / 4)).findIndex(c => /\s/u.test(c))
  return chars.slice(start > 0 && boundary >= 0 ? start + boundary + 1 : start)
}

type Props = { text: string; loop: boolean; active: boolean; leading?: boolean; className: string }

/** Update only this text node, not the entire chat or Markdown tree. A delta
 * replaces the target of the existing clock, not the clock itself. */
export const ThinkingPreview = memo(function ThinkingPreview({ text, loop, active, leading, className }: Props) {
  const output = useRef<HTMLElement>(null)
  const update = useRef<((value: string) => void) | undefined>(undefined)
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
    let chars: string[] = []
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
      node.textContent = chars.slice(0, cursor).join('')
      if (!animated || paused || !chars.length || timer !== undefined) { return }
      holding = cursor === chars.length
      if (holding && (!loop || (cursor === 1 && chars[0] === current))) { return }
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
    update.current = value => {
      if (current === value) { return }
      current = value
      const next = fit ? fittedTail(value, preview) : liveTail(value)
      if (holding) { cancel() }
      // Keep up with streaming without queuing old deltas. Only the current
      // fitted suffix is replayed once the stream pauses.
      let common = 0
      while (common < cursor && common < next.length && chars[common] === next[common]) { common++ }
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
      if (fit && current) { chars = fittedTail(current, preview) }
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
      const next = fittedTail(current, preview)
      if (next.join('') === chars.join('')) { return }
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
    if (update.current) { update.current(text) }
    else if (output.current) { output.current.textContent = text }
  }, [animated, loop, fit, text])

  return <span className={className} title={text} role="group" aria-label={text}
    data-response-public-status={loop || undefined} data-testid={!loop ? 'turn-thought-preview' : undefined}>
    <bdi aria-hidden="true" ref={output} />
  </span>
})
