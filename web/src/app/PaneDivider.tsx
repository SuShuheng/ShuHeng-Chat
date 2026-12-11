import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { DEFAULT_PANE_SIZES, paneRange, type Pane, type PaneMetrics } from './paneLayout.js'
import styles from './App.module.css'

type Props = {
  side: Pane; label: string; metrics: PaneMetrics
  onResize: (side: Pane, target: number) => void
  onCommit: () => void
}

export const PaneDivider = ({side,label,metrics,onResize,onCommit}: Props) => {
  const drag = useRef<{pointer: number; x: number; starting: number}>()
  const range = paneRange(side, metrics)
  const direction = side === 'left' ? 1 : -1

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return
    if (event.pointerType !== 'mouse') event.preventDefault()
    drag.current = { pointer:event.pointerId, x:event.clientX, starting:metrics[side] }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const saved = drag.current
    if (!saved || saved.pointer !== event.pointerId) return
    onResize(side, saved.starting + direction * (event.clientX - saved.x))
  }

  const stop = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointer !== event.pointerId) return
    drag.current = undefined
    onCommit()
  }

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = event.shiftKey ? 32 : 12
    let target: number
    switch (event.key) {
      case 'ArrowLeft': target = metrics[side] - direction * delta; break
      case 'ArrowRight': target = metrics[side] + direction * delta; break
      case 'Home': target = range.min; break
      case 'End': target = range.max; break
      default: return
    }
    event.preventDefault()
    onResize(side,target)
    onCommit()
  }

  return <div
    className={styles.divider + ' ' + (side === 'left' ? styles.leftDivider : styles.rightDivider)}
    role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
    aria-valuemin={range.min} aria-valuemax={range.max} aria-valuenow={metrics[side]}
    data-pane-divider={side}
    onPointerDown={start} onPointerMove={move} onPointerUp={stop}
    onPointerCancel={stop} onLostPointerCapture={stop}
    onKeyDown={key}
    onDoubleClick={() => { onResize(side,metrics.total * DEFAULT_PANE_SIZES[side]); onCommit() }}
  />
}
