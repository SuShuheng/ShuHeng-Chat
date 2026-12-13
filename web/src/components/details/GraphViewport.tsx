import { pageZoomRatio } from '../../services/settings.js'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useTheme } from '../../app/theme.js'
import { useTranslate } from '../../i18n/index.js'
import { renderMermaid } from '../../services/markdown/mermaid.js'
import { nodeLabel, nodePrimaryText, renderRoundGraphFallback, type GraphNode } from './conversationGraph.js'
import type { DetailsLabels } from './detailsLabels.js'
import styles from './ConversationDetails.module.css'

type Point = { x: number; y: number }
type View = Point & { scale: number }
type Context = Point & { key: string; identity: string }
const DEFAULT_VIEW = { x: 0, y: 0, scale: 1 }
const LONG_PRESS_MS = 500
const DRAG_THRESHOLD = 7
const minScale = 0.18
const maxScale = 4
const limit = (scale: number) => Math.max(minScale, Math.min(maxScale, scale))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const localPoint = (panel: HTMLElement, x: number, y: number) => {
  const rect = panel.getBoundingClientRect()
  const zoom = pageZoomRatio()
  return { x: (x - rect.left) / zoom, y: (y - rect.top) / zoom }
}
const identityOf = (node: GraphNode) => JSON.stringify([node.owner.id, node.message?.id, node.prompt?.id])
const keyFrom = (target: EventTarget | null) =>
  target instanceof Element ? target.closest('[data-branch-node]')?.getAttribute('data-branch-node') : null

export const GraphViewport = ({
  code, nodes, sessionId, labels, pending, onView, onBranch, onDelete, onRenderError,
}: {
  code: string
  nodes: GraphNode[]
  sessionId: string
  labels: DetailsLabels
  pending: boolean
  onView: (node: GraphNode) => void
  onBranch: (node: GraphNode) => void
  onDelete: (node: GraphNode) => void
  onRenderError: (failed: boolean) => void
}) => {
  const t = useTranslate()
  const dark = useTheme() === 'dark'
  const [result, setResult] = useState<{ code: string; dark: boolean; svg: string }>()
  const [view, setView] = useState<View>(DEFAULT_VIEW)
  const [context, setContext] = useState<Context>()
  const viewRef = useRef<View>(DEFAULT_VIEW)
  const viewport = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const fittedSession = useRef<string>()
  const points = useRef(new Map<number, Point>())
  const dragged = useRef(false)
  const origin = useRef<Point>()
  const hold = useRef<ReturnType<typeof setTimeout>>()
  const nodeByKey = new Map(nodes.map(node => [node.key, node]))
  const latestNodes = useRef(nodes)
  latestNodes.current = nodes
  const signature = code || nodes.map(node => node.key + ':' + (node.parent ?? '')).join('|')
  const svg = result?.code === signature && result.dark === dark ? result.svg : ''
  const contextNode = context ? nodeByKey.get(context.key) : undefined
  const current = contextNode && context?.identity === identityOf(contextNode) ? context : undefined
  const contextFor = (key: string, point: Point): Context | undefined => {
    const node = nodeByKey.get(key)
    return node ? { ...point, key, identity: identityOf(node) } : undefined
  }

  const cancelHold = () => {
    clearTimeout(hold.current)
    hold.current = undefined
  }

  const update = (v: View) => {
    viewRef.current = v
    setView(v)
  }

  const fit = () => {
    const el = viewport.current
    const inner = layer.current?.querySelector<SVGSVGElement>('svg')
    if (!el || !inner) { update(DEFAULT_VIEW); return }
    const v = inner.viewBox.baseVal
    const width = v.width || 220
    // Fit an ordinary fork on first open. Truly wide graphs preserve readable type and rely on panning.
    const scale = Math.min(1, Math.max(width > 900 ? 0.7 : 0.56, (el.clientWidth - 26) / width))
    const y = Math.min(64, Math.max(23, (el.clientHeight - v.height * scale) * 0.1))
    update({ x: (el.clientWidth - width * scale) / 2, y, scale })
  }

  useEffect(() => {
    let canceled = false
    onRenderError(false)
    cancelHold()
    setContext(undefined)
    const show = (value: string | null) => {
      if (value && !canceled) setResult({ code: signature, dark, svg: value })
    }
    const fallback = () => {
      if (canceled) return
      try { show(renderRoundGraphFallback(latestNodes.current)) }
      catch { onRenderError(true) }
    }
    if (code) void renderMermaid(code, dark, () => canceled, true).then(show).catch(fallback)
    else fallback()
    return () => { canceled = true; cancelHold() }
  }, [code, signature, dark, onRenderError])

  useLayoutEffect(() => {
    if (!svg || !layer.current) return
    const inner = layer.current.querySelector<SVGSVGElement>('svg')
    if (!inner) return
    const v = inner.viewBox.baseVal
    if (v.width > 0) inner.style.width = v.width + 'px'
    if (v.height > 0) inner.style.height = v.height + 'px'
    inner.removeAttribute('aria-roledescription')
    inner.setAttribute('role', 'group')
    if (fittedSession.current !== sessionId) {
      fittedSession.current = sessionId
      fit()
    }
  }, [svg, sessionId])

  useLayoutEffect(() => {
    if (!svg) return
    for (const item of Array.from(layer.current?.querySelectorAll<SVGGElement>('g.node') ?? [])) {
      const key = /^flowchart-(n\d+)-\d+$/.exec(item.id)?.[1]
      const node = key ? nodeByKey.get(key) : undefined
      if (!node) continue
      // Put actual text at the center of the node's shape. A native SVG
      // label avoids WebKit foreignObject clipping and inherited alignment.
      const shape = item.querySelector<SVGGraphicsElement>('rect, path, polygon')
      const title = item.querySelector<SVGTextElement>('[data-branch-title]')
        ?? document.createElementNS('http://www.w3.org/2000/svg', 'text')
      if (shape) {
        const {x, y, width, height} = shape.getBBox()
        item.querySelector('foreignObject')?.remove()
        title.setAttribute('data-branch-title', '')
        title.setAttribute('aria-hidden', 'true')
        title.setAttribute('x', String(x + width / 2))
        title.setAttribute('y', String(y + height / 2))
        title.setAttribute('text-anchor', 'middle')
        title.setAttribute('dominant-baseline', 'central')
        title.textContent = nodePrimaryText(node, labels)
        if (!title.parentNode) item.append(title)
        title.removeAttribute('textLength')
        if (width > 24 && title.getComputedTextLength() > width - 24) {
          title.setAttribute('textLength', String(width - 24))
          title.setAttribute('lengthAdjust', 'spacingAndGlyphs')
        }
      }
      for (const rect of item.querySelectorAll<SVGRectElement>('rect')) {
        rect.setAttribute('rx', '11')
        rect.setAttribute('ry', '11')
      }
      item.setAttribute('data-branch-node', node.key)
      item.setAttribute('data-node-kind', node.kind)
      item.setAttribute('data-node-current', String(node.current === true))
      item.setAttribute('tabindex', '0')
      item.setAttribute('role', 'button')
      item.setAttribute('aria-haspopup', 'menu')
      item.setAttribute('aria-expanded', String(current?.key === node.key))
      item.setAttribute('aria-label', nodeLabel(node, labels))
    }
  }, [svg, nodes, labels, current?.key, sessionId])

  useLayoutEffect(() => {
    if (!current || !menu.current || !viewport.current) return
    const panel = viewport.current
    const popover = menu.current
    const left = Math.max(8, Math.min(current.x + 9, panel.clientWidth - popover.offsetWidth - 8))
    const top = Math.max(8, Math.min(current.y + 9, panel.clientHeight - popover.offsetHeight - 8))
    popover.style.left = left + 'px'
    popover.style.top = top + 'px'
    popover.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }, [current])

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      cancelHold()
      setContext(undefined)
      const pivot = localPoint(element, event.clientX, event.clientY)
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1)
      const old = viewRef.current
      const scale = limit(old.scale * Math.exp(-delta * 0.0018))
      const factor = scale / old.scale
      update({ x: pivot.x - (pivot.x - old.x) * factor, y: pivot.y - (pivot.y - old.y) * factor, scale })
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const closeContext = (restore = false) => {
    if (restore && current) {
      layer.current?.querySelector<SVGElement>('[data-branch-node="' + current.key + '"]')?.focus({ preventScroll: true })
    }
    setContext(undefined)
  }

  const local = (event: { currentTarget: HTMLElement; clientX: number; clientY: number }) => {
    return localPoint(event.currentTarget, event.clientX, event.clientY)
  }
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (points.current.size >= 2) return
    const point = local(event)
    if (!points.current.size) {
      closeContext()
      dragged.current = false
      origin.current = point
      const key = keyFrom(event.target)
      const candidate = key ? contextFor(key, point) : undefined
      if (candidate && !pending) {
        cancelHold()
        hold.current = setTimeout(() => {
          hold.current = undefined
          if (points.current.size === 1 && !dragged.current) setContext(candidate)
        }, LONG_PRESS_MS)
      }
    }
    points.current.set(event.pointerId, point)
    if (points.current.size === 2) {
      dragged.current = true
      cancelHold()
      closeContext()
    }
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const previous = points.current.get(event.pointerId)
    if (!previous) return
    const position = local(event)
    points.current.set(event.pointerId, position)
    const other = [...points.current.entries()].find(([id]) => id !== event.pointerId)?.[1]
    const old = viewRef.current
    if (!dragged.current && distance(origin.current ?? previous, position) < DRAG_THRESHOLD) return
    dragged.current = true
    cancelHold()
    closeContext()
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (other) {
      const before = midpoint(previous, other)
      const after = midpoint(position, other)
      const scale = limit(old.scale * distance(position, other) / Math.max(1, distance(previous, other)))
      const factor = scale / old.scale
      update({ x: after.x - (before.x - old.x) * factor, y: after.y - (before.y - old.y) * factor, scale })
    } else {
      update({ ...old, x: old.x + position.x - previous.x, y: old.y + position.y - previous.y })
    }
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (!points.current.delete(event.pointerId)) return
    cancelHold()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const leave = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && !event.currentTarget.hasPointerCapture(event.pointerId)) end(event)
  }
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (current && event.key === 'Escape') {
      event.preventDefault()
      closeContext(true)
      return
    }
    if (current && menu.current?.contains(event.target as Node) && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const buttons = Array.from(menu.current.querySelectorAll('button'))
      if (event.key === 'Home') buttons[0]?.focus()
      else if (event.key === 'End') buttons.at(-1)?.focus()
      else buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length]?.focus()
      return
    }
    const optionKeys = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey) || event.key === 'Enter' || event.key === ' '
    const key = keyFrom(event.target)
    const owner = event.target instanceof Element ? event.target.closest('[data-branch-node]') : null
    if (!optionKeys || !key || !owner || pending) return
    event.preventDefault()
    const rect = owner.getBoundingClientRect()
    setContext(contextFor(key, localPoint(event.currentTarget, rect.left + rect.width / 2, rect.bottom)))
  }
  const activate = (action: (node: GraphNode) => void) => {
    const node = current ? nodeByKey.get(current.key) : undefined
    if (!node || pending) return
    closeContext(true)
    action(node)
  }

  return (
    <div className={styles.viewport} ref={viewport} aria-label={labels.canvas}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onPointerLeave={leave}
      onKeyDown={keyboard}
      onContextMenu={event => {
        event.preventDefault()
        const key = keyFrom(event.target)
        // Native touch callout must not create a second menu or bypass the hold timer.
        if (key && event.button === 2 && !pending && !points.current.size) {
          setContext(contextFor(key, local(event)))
        }
      }}>
      <div ref={layer} className={styles.layer}
        style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')' }}
        dangerouslySetInnerHTML={{ __html: svg }} />
      {current && <div className={styles.context} role="menu" aria-label={labels.title} ref={menu}
        onPointerDown={event => event.stopPropagation()}>
        <button type="button" role="menuitem" onClick={() => activate(onView)} disabled={pending}>{labels.view}</button>
        <button type="button" role="menuitem" onClick={() => activate(onBranch)} disabled={pending}>{labels.branchHere}</button>
        {contextNode?.owner.branch && (
          <button type="button" role="menuitem" onClick={() => activate(onDelete)} disabled={pending}>
            {t('deleteBranchAction')}
          </button>
        )}
      </div>}
    </div>
  )
}
