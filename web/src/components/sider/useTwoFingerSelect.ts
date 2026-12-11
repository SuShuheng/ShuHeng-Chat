import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'

type Selection = Set<string> | null

/** Prevent native scrolling only while sweeping with two fingers; one-finger scrolling remains native. */
export const useTwoFingerSelect = (
  list: RefObject<HTMLDivElement>,
  selection: Selection,
  setSelection: Dispatch<SetStateAction<Selection>>,
  enabled: boolean,
) => {
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  useEffect(() => {
    const element = list.current
    if (!element || !enabled) return
    let anchor: string | null = null
    let initial = new Set<string>()
    let add = true
    let centroid: { x: number; y: number } | null = null
    let frame = 0
    const idAt = (x: number, y: number) => {
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-session-id]')
      return row && element.contains(row) ? row.dataset.sessionId : undefined
    }
    const targetAt = (touches: TouchList) => {
      const [a, b] = Array.from(touches)
      if (!a || !b) return null
      return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, a, b }
    }
    const applyRange = (target: string) => {
      if (!anchor) return
      const ids = [...element.querySelectorAll<HTMLElement>('[data-session-id]')].map(row => row.dataset.sessionId!)
      const from = ids.indexOf(anchor)
      const to = ids.indexOf(target)
      if (from < 0 || to < 0) return
      const next = new Set(initial)
      for (const id of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) {
        if (add) next.add(id)
        else next.delete(id)
      }
      setSelection(next)
    }
    const scrollFrame = () => {
      frame = 0
      if (!anchor || !centroid) return
      const bounds = element.getBoundingClientRect()
      const edge = 36
      const distance = centroid.y < bounds.top + edge
        ? centroid.y - bounds.top - edge
        : centroid.y > bounds.bottom - edge ? centroid.y - bounds.bottom + edge : 0
      if (distance === 0) return
      const before = element.scrollTop
      element.scrollTop += Math.max(-18, Math.min(18, distance / 3))
      if (before === element.scrollTop) return
      const y = Math.max(bounds.top + 4, Math.min(bounds.bottom - 4, centroid.y))
      const id = idAt(centroid.x, y)
      if (id) applyRange(id)
      frame = requestAnimationFrame(scrollFrame)
    }
    const start = (event: TouchEvent) => {
      if (event.touches.length !== 2 || anchor || !event.cancelable) return
      const p = targetAt(event.touches)
      if (!p) return
      const bounds = element.getBoundingClientRect()
      if ([p.a, p.b].some(touch => touch.clientX < bounds.left || touch.clientX > bounds.right || touch.clientY < bounds.top || touch.clientY > bounds.bottom)) return
      const id = idAt(p.x, p.y) ?? idAt(p.a.clientX, p.a.clientY) ?? idAt(p.b.clientX, p.b.clientY)
      if (!id) return
      event.preventDefault()
      anchor = id
      initial = new Set(selectionRef.current ?? [])
      add = !initial.has(id)
      applyRange(id)
    }
    const move = (event: TouchEvent) => {
      if (!anchor || event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      const p = targetAt(event.touches)
      if (!p) return
      centroid = p
      const id = idAt(p.x, p.y)
      if (id) applyRange(id)
      if (!frame) frame = requestAnimationFrame(scrollFrame)
    }
    const end = () => {
      if (!anchor) return
      anchor = null
      centroid = null
      cancelAnimationFrame(frame)
      frame = 0
    }
    const guardClick = (event: MouseEvent) => {
      if (event.detail > 0 && anchor) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    element.addEventListener('touchstart', start, { passive: false })
    element.addEventListener('touchmove', move, { passive: false })
    element.addEventListener('touchend', end)
    element.addEventListener('touchcancel', end)
    element.addEventListener('click', guardClick, true)
    return () => {
      end()
      element.removeEventListener('touchstart', start)
      element.removeEventListener('touchmove', move)
      element.removeEventListener('touchend', end)
      element.removeEventListener('touchcancel', end)
      element.removeEventListener('click', guardClick, true)
    }
  }, [enabled, list, setSelection])
}
