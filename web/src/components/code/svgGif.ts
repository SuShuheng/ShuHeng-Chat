import { gifWriter } from './gifWriter.js'
import { svgTimeline } from './svgMotion.js'
import { svgImageURL } from './svgArtifact.js'
import { codeBytes } from './codeArtifactExport.js'

// Input is always the sanitized preview SVG, never the original model text.
// Sample isolated images at deterministic offsets (including paused CSS).
// No foreign DOM or script ever runs in the chat document.
export async function svgToGIF(svg: string, signal: AbortSignal, progress: (n: number) => void) {
  if (codeBytes(svg) > 512 * 1024) {
    throw Error('too-large')
  }
  const timeline = svgTimeline(svg)
  if (!(timeline.end > 0)) {
    throw Error('still')
  }
  const duration = Math.min(8, timeline.end)
  const count = Math.max(3, Math.min(100, Math.round(duration * 12.5)))
  const root = timeline.root
  const dimension = (key: string) => {
    const value = root.getAttribute(key) ?? ''
    return /^[\d.]+(?:px)?$/.test(value) ? parseFloat(value) : 0
  }
  const box = root
    .getAttribute('viewBox')
    ?.trim()
    .split(/[,\s]+/)
    .map(Number)
  const intrinsic = dimension('width') && dimension('height')
  const w = intrinsic ? dimension('width') : (box?.[2] ?? 300)
  const h = intrinsic ? dimension('height') : (box?.[3] ?? 150)
  if (!(w >= 1 && h >= 1 && w <= 100000 && h <= 100000)) {
    throw Error('invalid')
  }
  const ratio = Math.min(640 / Math.max(w, h), Math.sqrt(16_000_000 / (w * h * count)), 2)
  const width = Math.max(1, Math.floor(w * ratio)),
    height = Math.max(1, Math.floor(h * ratio))
  if (!box) {
    root.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
  }
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    throw Error('invalid')
  }
  const frames = gifWriter(width, height, timeline.loop)
  const deadline = performance.now() + 30000
  const check = () => {
    if (signal.aborted || document.hidden) {
      throw Error('cancelled')
    }
    if (performance.now() > deadline) {
      throw Error('too-large')
    }
  }
  try {
    for (let i = 0; i < count; i++) {
      check()
      const time = (i * duration) / count
      const image = new Image()
      image.src = svgImageURL(timeline.frame(time))
      let timeout = 0
      try {
        await Promise.race([
          image.decode(),
          new Promise<never>((_, reject) => {
            timeout = window.setTimeout(() => reject(Error('timeout')), 3000)
          }),
        ])
        check()
        ctx.clearRect(0, 0, width, height)
        ctx.drawImage(image, 0, 0, width, height)
        const delay = Math.max(
          2,
          Math.round(((i + 1) * duration * 100) / count) - Math.round(time * 100)
        )
        frames.add(ctx.getImageData(0, 0, width, height).data, delay)
      } finally {
        clearTimeout(timeout)
        image.removeAttribute('src')
      }
      progress(Math.round(((i + 1) * 100) / count))
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    check()
    return frames.finish()
  } finally {
    canvas.width = canvas.height = 1
  }
}
