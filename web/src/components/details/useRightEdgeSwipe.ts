import { useEffect, type RefObject } from 'react'

const EDGE_WIDTH = 48
const INTENT_DISTANCE = 18
const REJECT_DISTANCE = 12
const OPEN_DISTANCE = 64
const HORIZONTAL_RATIO = 1.55

type Gesture = { id: number; x: number; y: number; horizontal: boolean }

const blocked = () =>
  Math.abs((window.visualViewport?.scale ?? 1) - 1) > 0.01 ||
  Boolean(document.querySelector('[role="dialog"][aria-modal="true"], dialog[open], [role="menu"], [role="listbox"]'))

const ignore = 'input, textarea, select, [contenteditable]:not([contenteditable=false]), pre, canvas, iframe, [data-right-pane-grip]'

/** The outer Android system Back region may intercept; the usable band also extends inside it. */
export function useRightEdgeSwipe(
  frameRef: RefObject<HTMLDivElement>,
  sessionId: string | undefined,
  enabled: boolean,
  onOpen: () => void,
) {
  useEffect(() => {
    const frame = frameRef.current
    if (!frame || !sessionId || !enabled) return

    let gesture: Gesture | null = null
    const reset = () => { gesture = null }
    const start = (event: TouchEvent) => {
      reset()
      if (event.touches.length !== 1) return
      const touch = event.touches[0]
      const target = event.target
      if (!touch || !(target instanceof Element) || !target.closest('[data-layout-pane="chat"]') || target.closest(ignore)) return
      const fromEdge = frame.getBoundingClientRect().right - touch.clientX
      if (fromEdge < 0 || fromEdge > EDGE_WIDTH || blocked()) return
      gesture = {id: touch.identifier, x: touch.clientX, y: touch.clientY, horizontal: false}
    }
    const move = (event: TouchEvent) => {
      if (!gesture) return
      const touch = event.touches[0]
      if (event.touches.length !== 1 || touch?.identifier !== gesture.id || blocked()) { reset(); return }
      const dx = gesture.x - touch.clientX
      const dy = Math.abs(touch.clientY - gesture.y)
      // A vertical turn invalidates even an already-committed swipe. Do not
      // open after a winding gesture simply because the release lands leftward.
      if (dx < -REJECT_DISTANCE || (dy >= REJECT_DISTANCE && dy * HORIZONTAL_RATIO > dx)) {
        reset()
        return
      }
      if (!gesture.horizontal) {
        if (dx < INTENT_DISTANCE || dx < dy * HORIZONTAL_RATIO) return
        gesture.horizontal = true
      }
      if (event.cancelable) event.preventDefault()
    }
    const end = (event: TouchEvent) => {
      const previous = gesture
      reset()
      if (!previous?.horizontal || event.touches.length !== 0 || blocked()) return
      const touch = Array.from(event.changedTouches).find(item => item.identifier === previous.id)
      if (!touch) return
      const dx = previous.x - touch.clientX
      const dy = Math.abs(previous.y - touch.clientY)
      if (dx < OPEN_DISTANCE || dx < dy * HORIZONTAL_RATIO) return
      if (event.cancelable) event.preventDefault()
      onOpen()
    }
    document.addEventListener('touchstart', start, { passive: true })
    document.addEventListener('touchmove', move, { passive: false })
    document.addEventListener('touchend', end, { passive: false })
    document.addEventListener('touchcancel', reset, { passive: true })
    return () => {
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', reset)
    }
  }, [frameRef, sessionId, enabled, onOpen])
}
