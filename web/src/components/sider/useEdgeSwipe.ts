import { useEffect } from 'react'
import { openMobileSider, useMobileSider } from './mobileSiderState.js'

const EDGE_WIDTH = 24
const INTENT_DISTANCE = 12
const OPEN_DISTANCE = 64

type SwipeStart = { id: number; x: number; y: number; horizontal: boolean }

const canOpen = () =>
  Boolean(document.querySelector('[data-pane-frame][data-page="chat"]')) &&
  !useMobileSider.getState().open &&
  !document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]') &&
  Math.abs((window.visualViewport?.scale ?? 1) - 1) <= 0.01

/** Does not intercept an ordinary tap, vertical scroll, pinch, or a gesture in a modal. */
export const useEdgeSwipe = () => {
  useEffect(() => {
    let swipe: SwipeStart | null = null
    const reset = () => { swipe = null }
    const start = (event: TouchEvent) => {
      reset()
      if (event.touches.length !== 1 || !canOpen()) return
      const touch = event.touches[0]
      if (!touch || touch.clientX < 0 || touch.clientX > EDGE_WIDTH) return
      if (event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable], [role="menu"], [role="listbox"]')) return
      swipe = { id: touch.identifier, x: touch.clientX, y: touch.clientY, horizontal: false }
    }
    const move = (event: TouchEvent) => {
      if (!swipe) return
      const touch = event.touches[0]
      if (event.touches.length !== 1 || !touch || touch.identifier !== swipe.id || !canOpen()) {
        reset()
        return
      }
      const dx = touch.clientX - swipe.x
      const dy = Math.abs(touch.clientY - swipe.y)
      if (!swipe.horizontal) {
        if (dx < -INTENT_DISTANCE || (dy >= INTENT_DISTANCE && dy > dx)) { reset(); return }
        if (dx < INTENT_DISTANCE || dx < dy * 1.35) return
        swipe.horizontal = true
      }
      if (event.cancelable) event.preventDefault()
    }
    const end = (event: TouchEvent) => {
      const start = swipe
      reset()
      if (!start?.horizontal || event.touches.length !== 0 || !canOpen()) return
      const touch = Array.from(event.changedTouches).find(item => item.identifier === start.id)
      if (!touch) return
      const dx = touch.clientX - start.x
      const dy = Math.abs(touch.clientY - start.y)
      if (dx < OPEN_DISTANCE || dx < dy * 1.35) return
      if (event.cancelable) event.preventDefault()
      openMobileSider()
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
  }, [])
}
