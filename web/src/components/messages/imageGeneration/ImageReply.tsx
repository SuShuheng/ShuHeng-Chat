import { createPortal } from 'react-dom'
import { useTranslate } from '../../../i18n/index.js'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { isNative, sendNativeMessage } from '../../../services/api/nativeBridge.js'
import type { ImageJob } from '../../../services/chat/imageJobs.js'
import { quoteChatImage } from '../../../services/chat/quoteImage.js'
import { chatRasterBlob } from '../../../services/chat/visionFiles.js'
import { editImageInChat, retryImageJob } from '../../../services/chat/store.js'
import { ImageMaskEditor } from './ImageMaskEditor.js'
import { ImageGlyph } from './ImageGlyph.js'
import { useImageLabels } from './labels.js'
import { useImageViewport } from './useImageViewport.js'
import { showToast } from '../../base/toastState.js'
import { useViewerLabels } from './viewerLabels.js'
import styles from './ImageReply.module.css'

type Image = ImageJob['images'][number]
type EditorMode = 'edit'|'markup'|'remove'
type Menu = 'quick'|'share'|'more'|'prompt'|'ratio'
const resizeRatios = ['16:9','4:3','9:16','3:4','1:1'] as const
const imageData = /^data:image\/(png|jpeg|webp);base64,/iu

export function ImageReply({ sessionId, job, busy, presentationOnly=false }: { sessionId: string; job: ImageJob; busy: boolean; presentationOnly?:boolean }) {
  const t = useImageLabels()
  const translate = useTranslate()
  const l = useViewerLabels()
  const [quoting,setQuoting] = useState(false)
  const reason = job.error === 'image-auth' || job.error === 'image-not-configured' ? t.auth :
    job.error === 'image-quota' ? t.quota : job.error === 'image-model' ? t.model :
    job.error === 'image-rate' ? t.rate :
    job.error === 'image-not-active' ? t.inactive : job.error === 'image-not-saved' ? t.notSaved :
    ['image-invalid', 'image-invalid-source', 'image-invalid-mask', 'image-rejected'].includes(job.error ?? '') ? t.invalid : t.failed
  const explicit = /^(\d+)([xX:])(\d+)$/u.exec(job.request.size ?? '')
  const ratio = explicit ? Number(explicit[1]) / Number(explicit[3]) : 1
  const mismatches = explicit && explicit[2] !== ':' && job.images.some(({width,height}) =>
    width !== Number(explicit[1]) || height !== Number(explicit[3]))
  const images = job.images.filter(item => imageData.test(item.dataUrl))
  const dialog = useRef<HTMLDialogElement>(null)
  const quick = useRef<HTMLDivElement>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const [opened, setOpened] = useState(false)
  const [index, setIndex] = useState(0)
  const [stackIndex,setStackIndex] = useState(0)
  const [pull,setPull] = useState(0)
  const [moving,setMoving] = useState(false)
  const [exiting,setExiting] = useState(false)
  const gesture=useRef<{id:number;x:number;y:number;dx:number;horizontal:boolean}>()
  const blockClick=useRef(false)
  const animation=useRef<number>()
  const stackAt=(direction:number)=>images.length?(stackIndex+direction+images.length)%images.length:0
  const topImage=images[stackAt(0)]
  const stagger=images.length>1?Array.from({length:Math.min(2,images.length-1)},(_,i)=>images[stackAt((pull>0?-1:1)*(i+1))]!):[]
  const flip=(direction:number)=>{
    if(images.length<2||exiting)return
    const next=stackAt(direction)
    setMoving(false)
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStackIndex(next);setPull(0);return
    }
    setExiting(true)
    setPull(direction>0?-150:150)
    animation.current=window.setTimeout(()=>{setStackIndex(next);setPull(0);setExiting(false)},230)
  }
  const touchStack=(e:ReactPointerEvent<HTMLButtonElement>)=>{
    if(images.length<2||exiting||!e.isPrimary||e.button!==0)return
    blockClick.current=false
    gesture.current={id:e.pointerId,x:e.clientX,y:e.clientY,dx:0,horizontal:false}
  }
  const moveStack=(e:ReactPointerEvent<HTMLButtonElement>)=>{
    const g=gesture.current
    if(!g||g.id!==e.pointerId)return
    g.dx=e.clientX-g.x
    if(!g.horizontal && Math.abs(g.dx)>10 && Math.abs(g.dx)>(Math.abs(e.clientY-g.y)*1.25)){
      g.horizontal=true
      e.currentTarget.setPointerCapture(e.pointerId)
      blockClick.current=true
      setMoving(true)
    }
    if(g.horizontal)setPull(Math.max(-130,Math.min(130,g.dx*.85)))
  }
  const endStack=(e:ReactPointerEvent<HTMLButtonElement>,cancel=false)=>{
    const g=gesture.current
    if(!g||g.id!==e.pointerId)return
    gesture.current=undefined
    setMoving(false)
    if(g.horizontal && Math.abs(g.dx)>38 && !cancel)flip(g.dx<0?1:-1)
    else setPull(0)
  }

  const [editing, setEditing] = useState<EditorMode>()
  const [menu, setMenu] = useState<Menu>()
  const [sizeChoice, setSizeChoice] = useState<(typeof resizeRatios)[number]>()
  const ratioButton = useRef<HTMLButtonElement>(null)
  const [toast, setToast] = useState<{text:string;error?:boolean}>()
  const [saving, setSaving] = useState(false)
  const selected = images[Math.min(index, images.length - 1)]
  const onMove = (delta: number) => {
    if (images.length < 2) return
    reset()
    setIndex(value => (value + delta + images.length) % images.length)
    setSizeChoice(undefined)
    setMenu(undefined)
    setToast(undefined)
  }
  const { view, reset, zoom, pointerProps, imageProps } = useImageViewport(onMove)

  useEffect(()=>()=>window.clearTimeout(animation.current),[])
  useEffect(() => {
    const node = dialog.current
    if (opened && node && !node.open) node.showModal()
    return () => { if (node?.open) node.close() }
  }, [opened])
  useEffect(()=>{
    if(!toast)return
    const timer=window.setTimeout(()=>setToast(undefined),4500)
    return ()=>window.clearTimeout(timer)
  },[toast])
  useEffect(()=>{
    if(menu!=='quick')return
    const dismiss=(event:PointerEvent)=>{if(event.target instanceof Node && !quick.current?.contains(event.target))setMenu(undefined)}
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setMenu(undefined)}
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('keydown',escape)
    return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape)}
  },[menu])

  const close = () => {
    setOpened(false)
    setEditing(undefined)
    setSizeChoice(undefined)
    setMenu(undefined)
    setToast(undefined)
    requestAnimationFrame(()=>openButton.current?.focus({preventScroll:true}))
  }
  const open = () => {
    if(blockClick.current){blockClick.current=false;return}
    setIndex(stackAt(0))
    reset()
    setMenu(undefined)
    setToast(undefined)
    setOpened(true)
  }
  const edit = (mode:EditorMode) => { setMenu(undefined);setSizeChoice(undefined);setToast(undefined);setEditing(mode) }
  const toggle = (value:Menu) => setMenu(active=>active===value?undefined:value)
  const fileFor = (image:Image) => {
    const mime = imageData.exec(image.dataUrl)?.[1]?.toLowerCase()
    if (!mime) throw new Error('Invalid image')
    return 'ShuHeng-Chat-'+(index+1)+'.'+(mime==='jpeg'?'jpg':mime)
  }
  const download = (image:Image) => {
    const link=document.createElement('a')
    link.href=image.dataUrl
    link.download=fileFor(image)
    document.body.append(link)
    link.click()
    link.remove()
  }
  const save = async (image:Image) => {
    if(saving)return
    setSaving(true)
    setMenu(undefined)
    try {
      if(isNative) {
        await sendNativeMessage({op:'saveGeneratedImage',dataUrl:image.dataUrl})
        setToast({text:l.saved})
      } else {
        download(image)
        setToast({text:l.downloading})
      }
    } catch(error) {
      setToast({text:String(error).includes('image-photos-denied')?l.photosDenied:t.saveFailed,error:true})
    } finally {setSaving(false)}
  }
  const shareFile = async (image:Image) => {
    setMenu(undefined)
    try {
      if(isNative) await sendNativeMessage({op:'exportGeneratedImage',dataUrl:image.dataUrl})
      else {
        const blob=await (await fetch(image.dataUrl)).blob()
        const file=new File([blob],fileFor(image),{type:blob.type})
        if(navigator.canShare?.({files:[file]}))await navigator.share({files:[file]})
        else {download(image);setToast({text:l.downloading})}
      }
    } catch(error) {if(!(error instanceof DOMException&&error.name==='AbortError'))setToast({text:l.shareFailed,error:true})}
  }
  const sharePrompt = async (copy:boolean) => {
    try {
      if(!copy && isNative) await sendNativeMessage({op:'shareGeneratedPrompt',text:job.request.prompt})
      else if (!copy && navigator.share) await navigator.share({text:job.request.prompt})
      else {await navigator.clipboard.writeText(job.request.prompt);setToast({text:l.copied});setMenu(undefined)}
    } catch(error) {if(!(error instanceof DOMException&&error.name==='AbortError'))setToast({text:l.shareFailed,error:true})}
  }

  const toastView=toast?<div className={styles.toast} role={toast.error?'alert':'status'}>
    {toast.error?null:<ImageGlyph name="tick" size={17}/>}<span>{toast.text}</span>
  </div>:null
  return <div className={styles.reply} data-image-job-state={job.state}>
    {topImage ? <div className={styles.result} data-stacked={images.length > 1 || undefined} style={{'--image-ratio': images[0]!.width / images[0]!.height} as CSSProperties}>
      <button type="button" className={styles.stack} data-count={Math.min(images.length,3)} data-card-index={stackAt(0)}
        data-dragging={moving} data-out={exiting}
        style={{'--card-shift':pull+'px','--card-rotate':pull*.1+'deg','--reveal':Math.min(1,Math.abs(pull)/130)} as CSSProperties}
        aria-label={t.open+' ('+images.length+')'} title={t.open} onClick={open} ref={openButton}
        onPointerDown={touchStack} onPointerMove={moveStack} onPointerUp={e=>endStack(e)}
        onPointerCancel={e=>endStack(e,true)} onPointerLeave={e=>{if(!gesture.current?.horizontal)endStack(e,true)}}
        onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();blockClick.current=false;flip(e.key==='ArrowLeft'?-1:1)}}}>
        {[...stagger].reverse().map((item,i,back)=><span className={styles.back}
          style={{'--image-layer':back.length-i} as CSSProperties} key={i} aria-hidden>
          <img src={item.dataUrl} className={styles.checker} alt="" loading="lazy" draggable={false}/>
        </span>)}
        <img key={stackAt(0)} className={styles.front+' '+styles.checker} src={topImage.dataUrl} alt={t.alt} loading="lazy" draggable={false}/>
        {images.length>1?<span className={styles.count}><ImageGlyph name="stack" size={15}/>{images.length}</span>:null}
      </button>
      <div className={styles.quick} ref={quick}>
        <button type="button" className={styles.quickButton} onClick={()=>toggle('quick')} aria-expanded={menu==='quick'}>
          <ImageGlyph name="share" size={16}/>{l.share}
        </button>
        {menu==='quick'?<div className={styles.quickMenu}>
          <button type="button" onClick={()=>void shareFile(topImage)}>{l.shareImage}</button>
          <button type="button" disabled={saving} onClick={()=>void save(topImage)}>{t.save}</button>
        </div>:null}
      </div>
      {!opened&&toastView}
    </div>:null}
    {job.state==='pending'?<div role="status" className={styles.wait} data-image-wait style={{aspectRatio:Math.max(.55,Math.min(2.35,ratio))}}>
      <span className={styles.waitLabel}>{job.request.source?l.editPending:t.generating}</span>
      <div className={styles.dots} aria-hidden>{Array.from({length:195},(_,i)=><span className={styles.dot} key={i}
        style={{'--phase':((Math.floor(i/13)*2+i%13*3)%19)*-75+'ms'} as CSSProperties}/>)}</div>
    </div>:null}
    {mismatches?<p className={styles.notice}>{t.sizeMismatch}: {job.request.size} → {
      [...new Set(images.map(({width,height})=>width+'×'+height))].join(' / ')
    }</p>:null}
    {job.state==='failed'||job.state==='unknown'||(job.state==='complete'&&!images.length)?
      <p role="status" className={styles.notice}>{job.state==='failed'?reason:job.state==='unknown'?t.unknown:t.noImages}</p>:null}
    {!presentationOnly&&job.state!=='pending'&&job.state!=='unknown'?<div className={styles.actions}>
      {images.length<job.request.n?<button type="button" disabled={busy} onClick={()=>retryImageJob(sessionId,job,false)}>{t.retry}</button>:null}
      <button type="button" disabled={busy} onClick={()=>retryImageJob(sessionId,job,true)}><ImageGlyph name="refresh" size={15}/>{t.full}</button>
    </div>:null}
    {/* The full-screen viewer has its own pan/zoom in screen coordinates. */}
    {opened&&selected?createPortal(<dialog className={styles.dialog} ref={dialog} aria-label={editing?t.editTitle:t.open}
      onCancel={event=>{event.preventDefault();if(menu){setMenu(undefined);if(menu==='ratio')ratioButton.current?.focus()}else if(sizeChoice)setSizeChoice(undefined);else if(editing)setEditing(undefined);else close()}}
      onKeyDown={event=>{
        if(editing||event.altKey||event.metaKey||event.ctrlKey)return
        if(event.key==='ArrowLeft'){event.preventDefault();onMove(-1)}
        if(event.key==='ArrowRight'){event.preventDefault();onMove(1)}
      }}>
      {editing?<ImageMaskEditor key={editing+index} image={selected} mode={editing} disabled={busy} onCancel={()=>setEditing(undefined)}
        onSubmit={(prompt,mask,preview,region)=>{if(editImageInChat(sessionId,selected,prompt,mask,preview,region)) close();else showToast({key:'imageInvalidCall',type:'error'})}}/>:
        <div className={styles.gallery} data-multiple={images.length>1} data-checker={!selected.dataUrl.startsWith('data:image/jpeg')}>
          <div className={styles.viewport} data-photo-stage {...pointerProps} onClick={()=>{if(menu){setMenu(undefined);if(menu==='ratio')ratioButton.current?.focus()}}}>
            <img src={selected.dataUrl} alt={t.alt} draggable={false} {...imageProps}/>
          </div>
          <div className={styles.header}>
            <button type="button" className={styles.circle} onClick={close} aria-label={t.close}><ImageGlyph name="close"/></button>
            <span className={styles.counter}>{images.length>1?index+1+' / '+images.length:''}</span>
            <div className={styles.headerActions}>
              <button type="button" className={styles.circle} onClick={()=>toggle('more')} aria-label={l.more} aria-expanded={menu==='more'}><ImageGlyph name="more"/></button>
              <button type="button" className={styles.circle} disabled={saving} onClick={()=>void save(selected)} aria-label={t.save}><ImageGlyph name="save"/></button>
              <button type="button" className={styles.share} onClick={()=>toggle('share')} aria-expanded={menu==='share'}>{l.share}</button>
            </div>
          </div>
          {toastView}
          {menu==='share'||menu==='more'?<div className={styles.menu}>
            {menu==='share'?<><small>{l.share}</small>
              <button type="button" onClick={()=>void shareFile(selected)}>{l.shareImage}</button>
              {!presentationOnly&&<button type="button" onClick={()=>setMenu('prompt')}>{l.sharePrompt}</button>}
            </>:<>
              {isNative&&<button type="button" disabled={quoting} onClick={async()=>{
                setQuoting(true)
                try {
                  const result=await quoteChatImage(sessionId,async()=>chatRasterBlob(selected.dataUrl,18))
                  if ('error' in result) setToast({text:translate(result.error.key,result.error.params),error:true})
                  else if (result.added) close()
                } finally {setQuoting(false)}
              }}>{l.quote}</button>}
              <small>{l.zoom}</small>
              <div className={styles.zoomRow}>
                <button type="button" aria-label={t.zoomOut} disabled={view.scale<=1} onClick={()=>zoom(1/1.35)}><ImageGlyph name="minus"/></button>
                <button type="button" aria-label={t.reset} disabled={view.scale<=1} onClick={()=>reset()}><ImageGlyph name="reset"/></button>
                <button type="button" aria-label={t.zoomIn} disabled={view.scale>=6} onClick={()=>zoom(1.35)}><ImageGlyph name="plus"/></button>
              </div>
              {!presentationOnly&&<button type="button" onClick={()=>setMenu('prompt')}>{l.sharePrompt}</button>}
              {!presentationOnly&&job.state==='complete'?<button type="button" disabled={busy} onClick={()=>{retryImageJob(sessionId,job,true);close()}}>{t.full}</button>:null}
            </>}
          </div>:null}
          {images.length>1?<div className={styles.pager}>
            <button type="button" className={styles.circle} aria-label={t.prev} onClick={()=>onMove(-1)}><ImageGlyph name="prev" size={16}/></button>
            <span aria-hidden>{images.map((_,i)=><i className={i===index?styles.activeDot:undefined} key={i}/>)}</span>
            <button type="button" className={styles.circle} aria-label={t.next} onClick={()=>onMove(1)}><ImageGlyph name="next" size={16}/></button>
          </div>:null}
          {sizeChoice && !menu?<div className={styles.ratioSend} data-image-ratio-confirm>
            <button type="button" className={styles.circle} aria-label={l.clearRatio} onClick={()=>setSizeChoice(undefined)}><ImageGlyph name="close" size={16}/></button>
            <button type="button" className={styles.share} disabled={busy}
              onClick={()=>{if(editImageInChat(sessionId,selected,l.resizePrompt.replace('{ratio}',sizeChoice))) close();else showToast({key:'imageInvalidCall',type:'error'})}}>
              {l.sendRatio.replace('{ratio}',sizeChoice)}
            </button>
          </div>:null}
          <div className={styles.tools}>
            <button type="button" disabled={busy} aria-label={t.edit} onClick={()=>edit('edit')}>
              <span className={styles.circle}><ImageGlyph name="edit"/></span><span>{l.whole}</span>
            </button>
            <div className={styles.ratioAnchor}>
              <button type="button" disabled={busy} aria-label={l.resize} aria-expanded={menu==='ratio'} ref={ratioButton}
                onClick={()=>{if(menu==='ratio'){setMenu(undefined);return}setSizeChoice(undefined);toggle('ratio')}}>
                <span className={styles.circle}><ImageGlyph name="resize"/></span><span>{l.resize}</span>
              </button>
              {menu==='ratio'?<div className={styles.ratioMenu} role="group" aria-label={l.resize} data-image-ratio-list>
                {resizeRatios.map((value,i)=>{
                  const [w,h]=value.split(':').map(Number) as [number,number]
                  return <button type="button" disabled={busy} key={value}
                    onClick={()=>{setSizeChoice(value);setMenu(undefined);ratioButton.current?.focus()}}>
                    <span className={styles.ratioBadge} aria-hidden><i style={{width:15*w/Math.max(w,h),height:15*h/Math.max(w,h)}}/></span>
                    {l.ratios[i]} ({value})
                  </button>
                })}
              </div>:null}
            </div>
            {([['markup',l.markup,'mark'],['remove',l.remove,'remove']] as const).map(([mode,label,icon])=>
              <button type="button" disabled={busy} aria-label={label} key={mode} onClick={()=>edit(mode)}>
                <span className={styles.circle}><ImageGlyph name={icon}/></span><span>{label}</span>
              </button>)}
          </div>
          {menu==='prompt'?<div className={styles.sheetOverlay} onClick={()=>setMenu(undefined)}>
            <section className={styles.sheet} aria-label={l.sharePrompt} onClick={event=>event.stopPropagation()}>
              <div className={styles.grip}/><div className={styles.sheetTitle}><strong>{l.sharePrompt}</strong>
                <button type="button" onClick={()=>setMenu(undefined)} aria-label={t.close}><ImageGlyph name="close" size={18}/></button></div>
              <p>{l.privateNote}</p>
              <div className={styles.promptCard}><img src={selected.dataUrl} alt="" className={styles.checker}/><span>{job.request.prompt}</span></div>
              <div className={styles.sheetActions}><button type="button" onClick={()=>void sharePrompt(true)}><ImageGlyph name="copy" size={17}/>{l.copyPrompt}</button>
                <button type="button" className={styles.share} onClick={()=>void sharePrompt(false)}><ImageGlyph name="share" size={16}/>{l.share}</button></div>
            </section>
          </div>:null}
        </div>}
    </dialog>,document.body):null}
  </div>
}
