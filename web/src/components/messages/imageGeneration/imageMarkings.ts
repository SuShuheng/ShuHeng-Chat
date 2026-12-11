export type Point = [number, number]
export const shapes = ['line', 'arrow', 'rectangle', 'ellipse', 'triangle', 'diamond', 'star', 'heart'] as const
export type Shape = (typeof shapes)[number]
export type Tool = 'brush' | 'erase' | Shape

export type Stroke = { tool: Tool; points: Point[]; color: string; size: number }
export const renderMarks = (canvas: HTMLCanvasElement, strokes: readonly Stroke[], mask = false) => {
  const ctx = canvas.getContext('2d', { willReadFrequently: mask })
  if (!ctx) return null
  const { width, height } = canvas
  ctx.globalCompositeOperation = 'source-over'
  ctx.clearRect(0, 0, width, height)
  if (mask) {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
  }
  for (const stroke of strokes) {
    const first = stroke.points[0]
    if (!first) continue
    // A transparent pixel requests an edit; the eraser restores opaque pixels.
    ctx.globalCompositeOperation = (stroke.tool === 'erase') === mask ? 'source-over' : 'destination-out'
    const color = mask ? '#fff' : stroke.color
    ctx.strokeStyle = ctx.fillStyle = color
    ctx.lineWidth = Math.max(1, Math.min(width, height) * stroke.size)
    ctx.lineJoin = ctx.lineCap = 'round'
    const [x0, y0] = [first[0] * width, first[1] * height]
    const last = stroke.points.at(-1)!
    const [x1, y1] = [last[0] * width, last[1] * height]
    ctx.beginPath()
    if (stroke.points.length === 1 || Math.hypot(x1 - x0, y1 - y0) < 1.5 && stroke.tool !== 'brush' && stroke.tool !== 'erase') {
      ctx.arc(x0, y0, ctx.lineWidth / 2, 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    if (stroke.tool === 'brush' || stroke.tool === 'erase') {
      ctx.moveTo(x0, y0)
      for (const [x, y] of stroke.points.slice(1)) ctx.lineTo(x * width, y * height)
      ctx.stroke()
      continue
    }
    if (stroke.tool === 'line' || stroke.tool === 'arrow') {
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      if (stroke.tool === 'arrow') {
        const a = Math.atan2(y1 - y0, x1 - x0)
        const side = Math.min(Math.hypot(x1 - x0, y1 - y0) * .45, ctx.lineWidth * 3)
        ctx.moveTo(x1 - side * Math.cos(a - .6), y1 - side * Math.sin(a - .6))
        ctx.lineTo(x1, y1)
        ctx.lineTo(x1 - side * Math.cos(a + .6), y1 - side * Math.sin(a + .6))
      }
      ctx.stroke()
      continue
    }
    const l = Math.min(x0, x1), r = Math.max(x0, x1), t = Math.min(y0, y1), b = Math.max(y0, y1)
    const w = r - l, h = b - t, cx = (l + r) / 2, cy = (t + b) / 2
    const polygon = (points: Point[]) => {
      const [start, ...rest] = points
      ctx.moveTo(start![0], start![1])
      for (const [x, y] of rest) ctx.lineTo(x, y)
      ctx.closePath()
    }
    if (stroke.tool === 'rectangle') ctx.rect(l, t, w, h)
    if (stroke.tool === 'ellipse') ctx.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2)
    if (stroke.tool === 'triangle') polygon([[cx,t],[r,b],[l,b]])
    if (stroke.tool === 'diamond') polygon([[cx,t],[r,cy],[cx,b],[l,cy]])
    if (stroke.tool === 'star') polygon(Array.from({length: 10}, (_, i) => {
      const a = Math.PI * i / 5 - Math.PI / 2, radius = (i % 2 ? .24 : .5)
      return [cx + Math.cos(a) * radius * w, cy + Math.sin(a) * radius * h]
    }))
    if (stroke.tool === 'heart') {
      ctx.moveTo(cx, b)
      ctx.bezierCurveTo(l - w*.1, cy, l - w*.06, t, l + w*.25, t)
      ctx.bezierCurveTo(l + w*.38, t, l + w*.44, t + h*.08, cx, t + h*.2)
      ctx.bezierCurveTo(l + w*.56, t + h*.08, l + w*.62, t, l + w*.75, t)
      ctx.bezierCurveTo(r + w*.06, t, r + w*.1, cy, cx, b)
      ctx.closePath()
    }
    ctx.fill()
    ctx.stroke()
  }
  return ctx
}
// The transparent region and preview are built from the same pixel-space
// geometry; location is bounded by the mask itself, not by stroke centers.
export type EditRegion = [number, number, number, number]
export const makeEditSelection = (
  image: {width:number;height:number}, strokes: readonly Stroke[], artwork: HTMLImageElement | null,
) => {
  if (!strokes.some(stroke => stroke.tool !== 'erase')) return
  const target = document.createElement('canvas')
  target.width = image.width; target.height = image.height
  const ctx = renderMarks(target, strokes, true)
  if (!ctx) throw new Error('Invalid canvas')
  let left = image.width, top = image.height, right = 0, bottom = 0
  const maskPixels = ctx.getImageData(0, 0, target.width, target.height)
  for (let pos = 3; pos < maskPixels.data.length; pos += 4) {
    if (maskPixels.data[pos] > 127) continue
    // Binarize edit edges so all selected pixels use the same alpha semantics.
    maskPixels.data[pos] = 0
    const idx = (pos - 3) / 4
    const x = idx % image.width, y = Math.floor(idx / image.width)
    left = Math.min(left, x); top = Math.min(top, y)
    right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1)
  }
  if (left >= right || top >= bottom) return
  for (let pos = 3; pos < maskPixels.data.length; pos += 4) {
    if (maskPixels.data[pos]) maskPixels.data[pos] = 255
  }
  ctx.putImageData(maskPixels, 0, 0)
  const mask = target.toDataURL('image/png')
  if (!mask.startsWith('data:image/png;base64,') || mask.length > 11_184_840) throw new Error('Invalid mask')
  if (!artwork?.complete || artwork.naturalWidth !== image.width || artwork.naturalHeight !== image.height) {
    throw new Error('Image and mask do not share the same dimensions')
  }
  // Use an annotated copy only for the conversation attachment. The network
  // edit still receives the original raster alongside its separate alpha mask.
  const ink = document.createElement('canvas')
  ink.width = image.width; ink.height = image.height
  if (!renderMarks(ink, strokes)) throw new Error('Invalid annotation canvas')
  ctx.globalCompositeOperation = "source-over"
  ctx.clearRect(0, 0, image.width, image.height)
  ctx.drawImage(artwork, 0, 0)
  ctx.globalAlpha = .69
  ctx.drawImage(ink, 0, 0)
  let preview = target.toDataURL('image/png')
  // Preserve position and aspect if the optional display copy would be large.
  if (preview.length > 11_184_840) {
    const reduced = document.createElement('canvas')
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height))
    reduced.width = Math.max(1, Math.round(image.width * scale)); reduced.height = Math.max(1, Math.round(image.height * scale))
    const output = reduced.getContext('2d')
    if (!output) throw new Error('Invalid preview canvas')
    output.drawImage(target, 0, 0, reduced.width, reduced.height)
    preview = reduced.toDataURL('image/png')
    if (preview.length > 11_184_840) preview = reduced.toDataURL('image/jpeg', .9)
  }
  if (!/^data:image\/(png|jpeg);base64,/.test(preview) || preview.length > 11_184_840) throw new Error('Invalid markup preview')
  const region: EditRegion = [
    Math.floor(left * 1000 / image.width), Math.floor(top * 1000 / image.height),
    Math.ceil(right * 1000 / image.width), Math.ceil(bottom * 1000 / image.height),
  ]
  return { mask, preview, region }
}
