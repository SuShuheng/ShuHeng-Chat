import { useCallback, useEffect, useRef, useState, type PointerEvent, type SyntheticEvent, type WheelEvent } from 'react'

type Point = { x: number; y: number }
type View = Point & { scale: number }
const initial: View = { x: 0, y: 0, scale: 1 }
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const point = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY })

export function useImageViewport(onSwipe: (direction: number) => void) {
  const [view, setView] = useState(initial)
  const live = useRef(initial)
  const pointers = useRef(new Map<number, Point>())
  const swipe = useRef<Point | null>(null)
  const element = useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [area, setArea] = useState({ width: 0, height: 0 })
  const [raster, setRaster] = useState({ width: 0, height: 0 })
  const measured = useRef({ width: 0, height: 0 })
  const setElement = useCallback((node: HTMLDivElement | null) => {
    element.current = node
    setStage(node)
  }, [])
  const ratio = raster.width && raster.height ? raster.width / raster.height : 0
  const width = ratio ? Math.min(area.width, area.height * ratio) : 0
  const height = ratio ? width / ratio : 0
  measured.current = { width, height }
  const change = (next: View) => {
    const scale = Math.min(6, Math.max(1, next.scale))
    const rect = element.current?.getBoundingClientRect()
    // Clamp against the actual fitted raster, never its enclosing hit area.
    const limitX = Math.max(0, (measured.current.width * scale - (rect?.width ?? 0)) / 2)
    const limitY = Math.max(0, (measured.current.height * scale - (rect?.height ?? 0)) / 2)
    live.current = scale === 1 ? initial : {
      scale,
      x: Math.max(-limitX, Math.min(limitX, next.x)),
      y: Math.max(-limitY, Math.min(limitY, next.y)),
    }
    setView(live.current)
  }
  const reset = () => change(initial)
  const zoom = (factor: number) => {
    const before = live.current
    const ratio = Math.min(6, Math.max(1, before.scale * factor)) / before.scale
    change({ scale: before.scale * ratio, x: before.x * ratio, y: before.y * ratio })
  }

  useEffect(() => {
    if (!stage) return
    const resize = () => {
      const next = {width: stage.clientWidth, height: stage.clientHeight}
      setArea(prev => {
        if (prev.width === next.width && prev.height === next.height) return prev
        return next
      })
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stage])
  // Fit the whole image again on orientation/viewport change; do not carry a
  // portrait pan offset to the landscape viewport (or vice versa).
  useEffect(() => { reset() }, [area.width, area.height, stage])
  const onImageLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const {naturalWidth, naturalHeight} = event.currentTarget
    setRaster({width: naturalWidth, height: naturalHeight})
  }

  return {
    view, reset, zoom,
    imageProps: {
      onLoad: onImageLoad,
      style: {width, height, transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')'},
    },
    pointerProps: {
      ref: setElement,
      onDoubleClick() {
        if (live.current.scale > 1) reset()
        else zoom(2)
      },
      onWheel(e: WheelEvent<HTMLDivElement>) {
        if (!e.deltaY) return
        zoom(e.deltaY < 0 ? 1.18 : 1 / 1.18)
      },
      onPointerDown(e: PointerEvent<HTMLDivElement>) {
        if (e.button !== 0 || pointers.current.size >= 2) return
        e.currentTarget.setPointerCapture(e.pointerId)
        pointers.current.set(e.pointerId, point(e))
        swipe.current = pointers.current.size === 1 && live.current.scale === 1 ? point(e) : null
      },
      onPointerMove(e: PointerEvent<HTMLDivElement>) {
        const before = pointers.current.get(e.pointerId)
        if (!before) return
        const now = point(e)
        const same = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1]
        pointers.current.set(e.pointerId, now)
        const current = live.current
        if (same) {
          const priorMiddle = middle(same, before)
          const afterMiddle = middle(same, now)
          const rect = e.currentTarget.getBoundingClientRect()
          const cx = rect.left + rect.width / 2
          const cy = rect.top + rect.height / 2
          const ratio = Math.min(6, Math.max(1, current.scale * distance(same, now) / Math.max(5, distance(same, before)))) / current.scale
          change({ scale: current.scale * ratio, x: afterMiddle.x - cx - (priorMiddle.x - cx - current.x) * ratio,
            y: afterMiddle.y - cy - (priorMiddle.y - cy - current.y) * ratio })
        } else if (current.scale > 1) change({ ...current, x: current.x + now.x - before.x, y: current.y + now.y - before.y })
      },
      onPointerUp(e: PointerEvent<HTMLDivElement>) {
        if (!pointers.current.delete(e.pointerId)) return
        const start = swipe.current
        swipe.current = null
        if (!start || pointers.current.size || live.current.scale > 1) return
        const dx = e.clientX - start.x
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(e.clientY - start.y) * 1.5) onSwipe(dx > 0 ? -1 : 1)
      },
      onLostPointerCapture(e: PointerEvent<HTMLDivElement>) {
        if (pointers.current.delete(e.pointerId)) swipe.current = null
      },
    },
  }
}
