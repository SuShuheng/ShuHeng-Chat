export type Pane = 'left' | 'right'
export type PaneSizes = Record<Pane, number>
export type PaneVisibility = Record<Pane, boolean>
export type PaneMetrics = PaneSizes & { total: number; center: number; minSide: number; sideBudget: number }
export const DEFAULT_PANE_SIZES: PaneSizes = { left: 0.225, right: 0.245 }
const limit = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const otherPane = (side: Pane): Pane => side === 'left' ? 'right' : 'left'
const saneRatio = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 0.5 ? value : fallback

export const sanitizePaneSizes = (value: unknown): PaneSizes => {
  const raw = value as Partial<PaneSizes> | null
  return { left: saneRatio(raw?.left, DEFAULT_PANE_SIZES.left), right: saneRatio(raw?.right, DEFAULT_PANE_SIZES.right) }
}

/** Integer pixel widths; no combination can take more than half away from chat. */
export const measurePanes = (width: number, raw: PaneSizes, show: PaneVisibility): PaneMetrics => {
  const total = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  const sideBudget = Math.floor(total / 2)
  const count = Number(show.left) + Number(show.right)
  const minSide = count ? Math.min(144, Math.floor(sideBudget / count)) : 0
  const prefs = sanitizePaneSizes(raw)
  let left = show.left ? limit(Math.round(total * prefs.left), minSide, sideBudget) : 0
  let right = show.right ? limit(Math.round(total * prefs.right), minSide, sideBudget) : 0
  if (left + right > sideBudget) {
    // Reopening a second panel or changing orientation must not force the chat below 50%.
    const extraLeft = left - minSide, extraRight = right - minSide
    const extras = extraLeft + extraRight
    left = minSide + Math.floor((sideBudget - 2 * minSide) * (extras ? extraLeft / extras : 0))
    right = sideBudget - left
  }
  return { total, left, right, center: total - left - right, minSide, sideBudget }
}

export const paneRange = (side: Pane, metrics: PaneMetrics) => ({
  min: metrics.minSide,
  max: metrics.sideBudget - metrics[otherPane(side)],
})

export const resizePane = (side: Pane, target: number, raw: PaneSizes, metrics: PaneMetrics, show: PaneVisibility): PaneSizes => {
  if (!metrics.total || !show[side] || !Number.isFinite(target)) return raw
  const { min, max } = paneRange(side, metrics)
  const changed = limit(Math.round(target), min, max)
  const other = otherPane(side)
  // Keep the neighbor at its current visible size while resizing this divider.
  return {
    ...raw,
    ...(show[other] && { [other]: metrics[other] / metrics.total }),
    [side]: changed / metrics.total,
  }
}
