import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { DEFAULT_PANE_SIZES, measurePanes, resizePane, sanitizePaneSizes, type Pane, type PaneVisibility } from './paneLayout.js'

const key = 'shuheng-chat:tablet-pane-sizes:v1'
const loadSizes = () => {
  try { return sanitizePaneSizes(JSON.parse(localStorage.getItem(key) ?? 'null')) }
  catch { return DEFAULT_PANE_SIZES }
}

export const usePaneLayout = (frame: RefObject<HTMLDivElement | null>, show: PaneVisibility) => {
  const [width, setWidth] = useState(0)
  const [requested, setRequested] = useState(loadSizes)
  const preferred = useRef(requested)
  const actual = measurePanes(width, requested, show)

  useLayoutEffect(() => {
    const node = frame.current
    if (!node) return
    const measure = () => setWidth(node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [frame])

  const apply = (side: Pane, target: number) => {
    const nodeWidth = frame.current?.clientWidth ?? width
    const previous = preferred.current
    const next = resizePane(side, target, previous, measurePanes(nodeWidth, previous, show), show)
    if (next.left === previous.left && next.right === previous.right) return
    preferred.current = next
    setRequested(next)
  }

  const commit = () => {
    try { localStorage.setItem(key, JSON.stringify(preferred.current)) } catch { /* layout remains available in memory */ }
  }
  return { actual, apply, commit }
}
