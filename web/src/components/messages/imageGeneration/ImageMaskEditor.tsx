import { isAndroid } from '../../../services/api/nativeBridge.js'
import { useRef, useState, type CSSProperties, type PointerEvent, type SVGProps } from 'react'
import type { ImageJob } from '../../../services/chat/imageJobs.js'
import { useEditorLabels } from './editorLabels.js'
import { makeEditSelection, renderMarks, shapes, type EditRegion, type Point, type Stroke, type Tool } from './imageMarkings.js'
import styles from './ImageMaskEditor.module.css'

export type ImageEditorMode = 'edit' | 'markup' | 'remove'
type Glyph = Tool | 'back' | 'shapes' | 'undo' | 'check' | 'clear' | 'plus' | 'send'
const paths: Record<Glyph, string> = {
  back: 'M14.5 5 8 12l6.5 7',
  brush: 'M3.2 14c4.8-6 11.2-11 12.9-8.6 1.7 2.3-9 12.1-7 13.4 1.9 1.3 7.4-7 9.5-5.4 1.1.8-3 5.7-1.2 6.4.8.3 1.9-.5 3.5-1.8',
  shapes: 'M12 3 7.5 10h9L12 3ZM3 14h7v7H3zM21 17.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  erase: 'M4.5 11.5 12 4a2 2 0 0 1 2.8 0l5.2 5.2a2 2 0 0 1 0 2.8l-7.5 7.5a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8Zm3.1-3.2 8.1 8.1',
  undo: 'm9 5-5 5 5 5M4 10h10a5 5 0 1 1 0 10h-3',
  check: 'm5 12 4.5 4.5L19 7',
  clear: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14',
  send: 'M12 19V5m-6 6 6-6 6 6',
  line: 'm5 19 14-14',
  arrow: 'M5 19 19 5M10 5h9v9',
  rectangle: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z',
  ellipse: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  triangle: 'M10.8 5 3.7 17.5A1 1 0 0 0 4.6 19h14.8a1 1 0 0 0 .9-1.5L13.2 5a1.4 1.4 0 0 0-2.4 0Z',
  diamond: 'm11 3.5-7.5 7.6a1.3 1.3 0 0 0 0 1.8l7.6 7.6a1.3 1.3 0 0 0 1.8 0l7.6-7.6a1.3 1.3 0 0 0 0-1.8l-7.6-7.6a1.3 1.3 0 0 0-1.9 0Z',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z',
  heart: 'M12 20c-2.4-1.4-8.5-5.2-8.5-10 0-4.3 5.3-5.9 8.5-2.2 3.2-3.7 8.5-2.1 8.5 2.2 0 4.8-6.1 8.6-8.5 10Z',
}
const Icon = ({name,...props}: {name: Glyph} & SVGProps<SVGSVGElement>) =>
  <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
    <path d={paths[name]} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
const palette = ['#ffffff','#090909','#99999b','#ff454b','#ff9537','#ffd52c','#29ce5b','#308cf2']

export function ImageMaskEditor({ image, onSubmit, onCancel, disabled, mode = 'edit' }: {
  image: ImageJob['images'][number]
  onSubmit: (prompt: string, mask?: string, markedPreview?: string, region?: EditRegion) => void
  onCancel: () => void
  disabled: boolean
  mode?: ImageEditorMode
}) {
  const t = useEditorLabels()
  const canvas = useRef<HTMLCanvasElement>(null)
  const artwork = useRef<HTMLImageElement>(null)
  const pointer = useRef<number | null>(null)
  const strokes = useRef<Stroke[]>([])
  const [count, setCount] = useState(0)
  const [available, setAvailable] = useState(false)
  const [tool, setTool] = useState<Tool>('brush')
  const [shapeOpen, setShapeOpen] = useState(false)
  const [regions, setRegions] = useState(false)
  const simpleEdit = mode === 'edit'
  const [color, setColor] = useState(mode === 'remove' ? '#70bdff' : mode === 'markup' ? '#ffffff' : '#fb3974')
  const [size, setSize] = useState(4.5)
  const [prompt, setPrompt] = useState('')
  const [withPrompt, setWithPrompt] = useState(mode === 'edit')
  const [error, setError] = useState('')
  const activeShape = tool !== 'brush' && tool !== 'erase'
  const markup = mode === 'markup' && !withPrompt
  const marking = markup || mode === 'remove'
  const previewScale = Math.min(1, 1024 / Math.max(image.width, image.height))
  const preview = {
    width: Math.max(1, Math.round(image.width * previewScale)),
    height: Math.max(1, Math.round(image.height * previewScale)),
  }
  const aspect = image.width / image.height

  const read = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect()
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height]
  }
  const redraw = () => { if (canvas.current) renderMarks(canvas.current, strokes.current) }
  const checkSelection = () => {
    const node = canvas.current
    const brushes = strokes.current
    if (!node || !brushes.some(stroke => stroke.tool !== 'erase')) { setAvailable(false); return }
    if (!brushes.some(stroke => stroke.tool === 'erase')) { setAvailable(true); return }
    const bytes = node.getContext('2d')?.getImageData(0, 0, node.width, node.height).data
    let hasMarks = false
    if (bytes) {
      for (let i = 3; i < bytes.length; i += 4) {
        if (bytes[i]! > 220) { hasMarks = true; break }
      }
    }
    setAvailable(hasMarks)
  }
  const refresh = () => { redraw(); setCount(strokes.current.length); setError(''); checkSelection() }
  const undo = () => { if (pointer.current === null) { strokes.current.pop(); refresh() } }
  const onSend = (value: string) => {
    const input = value.trim()
    if (!input || disabled) return
    try {
      const selection = makeEditSelection(image, strokes.current, artwork.current)
      if ((mode === 'remove' || available) && !selection) { setError(t.noMark); return }
      onSubmit(input, selection?.mask, selection?.preview, selection?.region)
    } catch {
      setError(t.failed)
    }
  }
  const toggleRegions = () => {
    setShapeOpen(false)
    setRegions(value => !value)
  }
  const back = () => {
    if (shapeOpen) { setShapeOpen(false); return }
    if (mode === 'markup' && withPrompt) { setWithPrompt(false); return }
    onCancel()
  }

  return (
    <section className={styles.editor} data-image-editor-mode={mode} data-prompt-open={withPrompt}
      data-image-region-open={simpleEdit && regions}
      onKeyDown={event => {
        if (event.key === 'Escape' && (shapeOpen || mode === 'markup' && withPrompt)) {
          event.preventDefault(); event.stopPropagation(); back()
        } else if (event.key === 'Escape' && simpleEdit && regions) {
          event.preventDefault(); event.stopPropagation(); toggleRegions()
        }
        if (event.key.toLowerCase() === 'z' && (event.metaKey || event.ctrlKey) &&
          !(event.target instanceof HTMLTextAreaElement)) { event.preventDefault(); undo() }
      }}>
      <header className={styles.header}>
        <button className={styles.circle} type="button" onClick={back} aria-label={t.back} title={t.back}><Icon name="back" /></button>
        {markup ? <div className={styles.segment} role="group" aria-label={t.markup}>
          <button type="button" aria-label={t.brush} title={t.brush} aria-pressed={tool === 'brush'}
            onClick={() => { setTool('brush'); setShapeOpen(false) }}><Icon name="brush" /></button>
          <button type="button" aria-label={t.shapes} title={t.shapes} aria-pressed={activeShape}
            aria-expanded={shapeOpen} onClick={() => setShapeOpen(!shapeOpen)}><Icon name={activeShape ? tool : 'shapes'} /></button>
          <button type="button" aria-label={t.erase} title={t.erase} aria-pressed={tool === 'erase'}
            onClick={() => { setTool('erase'); setShapeOpen(false) }}><Icon name="erase" /></button>
        </div> : <strong className={styles.title}>{t[mode]}</strong>}
        {markup ? <button className={styles.circle} type="button" aria-label={t.undo} title={t.undo} disabled={!count} onClick={undo}><Icon name="undo" /></button> :
          mode === 'remove' ? <button className={styles.white} type="button" disabled={disabled || !available} onClick={() => onSend(t.removePrompt)}>{t.send}</button> : <span />}
      </header>
      {shapeOpen ? <div className={styles.shapePicker} role="group" aria-label={t.shapes}>
        {shapes.map(shape => <button type="button" key={shape} title={t[shape]} aria-label={t[shape]} aria-pressed={tool === shape}
          onClick={() => { setTool(shape); setShapeOpen(false) }}><Icon name={shape} /></button>)}
      </div> : null}
      <div className={styles.stage} onPointerDown={() => { if (shapeOpen) setShapeOpen(false) }}>
        <div className={styles.artwork} style={{ '--image-aspect': aspect } as CSSProperties}>
        <div className={styles.frame}>
          <img ref={artwork} src={image.dataUrl} alt={t.alt} draggable={false} />
          <canvas {...preview} ref={canvas} aria-label={t.brush} aria-hidden={simpleEdit && !regions}
            onPointerDown={event => {
              if (simpleEdit && !regions) return
              if (pointer.current !== null || event.button !== 0 || strokes.current.length >= 300) return
              pointer.current = event.pointerId
              event.currentTarget.setPointerCapture(event.pointerId)
              strokes.current.push({ tool, color, points: [read(event)], size: (tool === 'erase' ? size * 1.35 : size) / 100 })
              refresh()
            }}
            onPointerMove={event => {
              if (pointer.current !== event.pointerId) return
              const stroke = strokes.current.at(-1)
              if (!stroke || stroke.points.length >= 6000) return
              if (stroke.tool === 'brush' || stroke.tool === 'erase') stroke.points.push(read(event))
              else stroke.points[1] = read(event)
              redraw()
            }}
            onPointerCancel={event => {
              if (pointer.current === event.pointerId) {
                pointer.current = null
                strokes.current.pop()
                refresh()
              }
            }}
            onLostPointerCapture={event => {
              if (pointer.current === event.pointerId) {
                pointer.current = null
                checkSelection()
              }
            }} />
          {simpleEdit && !regions ? <button type="button" className={styles.imageHit}
            aria-label={t.reveal} onClick={toggleRegions} /> : null}
        </div>
        {simpleEdit ? <p className={styles.inlineHint}>{regions ? t.drawHint : t.regionHint}</p> : null}
        </div>
      </div>
      {marking ? <div className={styles.slider}>
        <input type="range" min="1.5" max="22" step=".5" value={size} aria-label={t.width} title={t.width}
          onChange={event => setSize(Number(event.target.value))} />
      </div> : null}
      {markup ? <footer className={styles.palette}>
        <div className={styles.swatches}>
          {isAndroid ? <details className={styles.hexPicker}>
            <summary className={styles.custom} title={t.custom} aria-label={t.custom}
              style={{ '--swatch': color } as CSSProperties} />
            <input type="text" aria-label={t.custom + ' (HEX)'} maxLength={7}
              key={color} defaultValue={color} placeholder="#RRGGBB"
              onKeyDown={event => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                event.currentTarget.blur()
                event.currentTarget.closest('details')?.removeAttribute('open')
              }}
              onBlur={event => {
                const hex = event.currentTarget.value.trim().replace(/^#/,'')
                if (/^[a-f0-9]{6}$/i.test(hex)) setColor('#' + hex.toLowerCase())
                else event.currentTarget.value = color
              }} />
          </details> : <label className={styles.custom} title={t.custom} style={{ '--swatch': color } as CSSProperties}>
            <input type="color" aria-label={t.custom} value={color} onChange={event => setColor(event.target.value)} />
          </label>}
          {palette.slice(1).map((shade, i) => <button type="button" className={styles.swatch} key={shade}
            style={{ '--swatch': shade } as CSSProperties} aria-label={t.color + ' ' + (i + 1)}
            aria-pressed={color === shade} onClick={() => setColor(shade)} />)}
        </div>
        <button type="button" className={styles.blue} disabled={!available} title={t.confirm} aria-label={t.confirm}
          onClick={() => { setWithPrompt(true); setTool('brush') }}><Icon name="check" /></button>
      </footer> : null}
      {simpleEdit ? <form className={styles.compactPanel} onSubmit={event => { event.preventDefault(); onSend(prompt) }}>
        {regions ? <div className={styles.regionTools} role="group" aria-label={t.region}>
          <button type="button" className={styles.circle} title={t.brush} aria-label={t.brush} aria-pressed={tool === 'brush'}
            onClick={() => { setTool('brush'); setShapeOpen(false) }}><Icon name="brush" /></button>
          <button type="button" className={styles.circle} title={t.shapes} aria-label={t.shapes}
            aria-pressed={activeShape} aria-expanded={shapeOpen}
            onClick={() => setShapeOpen(value => !value)}><Icon name={activeShape ? tool : 'shapes'} /></button>
          <button type="button" className={styles.circle} title={t.erase} aria-label={t.erase} aria-pressed={tool === 'erase'}
            onClick={() => { setTool('erase'); setShapeOpen(false) }}><Icon name="erase" /></button>
          <button type="button" className={styles.circle} title={t.undo} aria-label={t.undo} disabled={!count} onClick={undo}><Icon name="undo" /></button>
        </div> : null}
        <div className={styles.compactPill}>
          <button type="button" className={styles.compactControl} aria-label={t.region}
            aria-expanded={regions} title={t.region} onClick={toggleRegions}><Icon name={regions ? 'clear' : 'plus'} /></button>
          <textarea rows={1} aria-label={t.prompt} placeholder={t.overall} value={prompt} maxLength={12000}
            onChange={event => { setPrompt(event.target.value); setError('') }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault(); onSend(prompt)
              }
            }} />
          <button type="submit" className={styles.compactSend} aria-label={t.submit} title={t.submit}
            disabled={disabled || !prompt.trim()}><Icon name="send" /></button>
        </div>
      </form> : withPrompt ? <form className={styles.promptPanel} onSubmit={event => { event.preventDefault(); onSend(prompt) }}>
        <div className={styles.quickTools}>
          <button type="button" className={styles.circle} title={t.brush} aria-label={t.brush} aria-pressed={tool === 'brush'}
            onClick={() => setTool('brush')}><Icon name="brush" /></button>
          <button type="button" className={styles.circle} title={t.erase} aria-label={t.erase} aria-pressed={tool === 'erase'}
            onClick={() => setTool('erase')}><Icon name="erase" /></button>
          <button type="button" className={styles.circle} title={t.undo} aria-label={t.undo} disabled={!count} onClick={undo}><Icon name="undo" /></button>
          <button type="button" className={styles.circle} title={t.clear} aria-label={t.clear} disabled={!count}
            onClick={() => { if (pointer.current === null) { strokes.current = []; refresh() } }}><Icon name="clear" /></button>
          <span>{t.whole}</span>
        </div>
        <div className={styles.promptRow}>
          <textarea rows={2} aria-label={t.prompt} placeholder={t.prompt} value={prompt} maxLength={12000}
            onChange={event => { setPrompt(event.target.value); setError('') }} />
          <button type="submit" className={styles.white} disabled={disabled || !prompt.trim()}>{t.submit}</button>
        </div>
      </form> : null}
      {mode === 'remove' && count ? <footer className={styles.removeFooter}>
        <button type="button" className={styles.circle} aria-label={t.undo} title={t.undo} onClick={undo}><Icon name="undo" /></button>
      </footer> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </section>
  )
}
