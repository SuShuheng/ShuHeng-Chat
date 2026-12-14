import {useTranslate} from '../../i18n/index.js'
import {memo,useEffect,useId,useMemo,useReducer,useRef,useState} from 'react'
import Prism from 'prismjs'
import {getHighlightLang,isHighlightLoaded,loadHighlight} from '../../services/markdown/highlight.js'
import {artifactKind,artifactTitle,openCodePreview,openCodePreviewOnce,useCodePreferences,type CodeArtifact} from '../../services/chat/codePreview.js'
import {ArtifactButton,CodeDots,CodeShare,useRenderedSVG} from '../code/CodeTools.js'
import {codeBytes,MAX_CODE_BYTES} from '../code/codeArtifactExport.js'
import {svgImageURL} from '../code/svgArtifact.js'
import {MermaidDiagram} from './MermaidDiagram.js'
import artifactStyles from '../code/CodeArtifacts.module.css'
import styles from './CodeBlock.module.css'

export const CodeBlock = memo(function CodeBlock({
  code, infostring, loading=false, sealed=false, artifacts=false, live=false, explicitArtifact, autoOpenKey,
}:{
  code:string;infostring:string;loading?:boolean;sealed?:boolean;artifacts?:boolean;live?:boolean;explicitArtifact?:CodeArtifact;autoOpenKey?:string
}) {
  const t=useTranslate()
  const id='artifact-'+useId().replace(/[^a-zA-Z0-9._-]/g,'-')
  const kind=artifacts ? artifactKind(infostring) : undefined
  const mode=useCodePreferences(s=>s.renderMode)
  const autoOpen=useCodePreferences(s=>s.autoOpenHTML)
  const [requested,setRequested]=useState(false)
  const [sourceOnly,setSourceOnly]=useState(false)
  const [showDiagram,setShowDiagram]=useState(true)
  const firstSeal=useRef(false)
  const fits=useMemo(()=>kind&&sealed&&codeBytes(code)<=MAX_CODE_BYTES&&!!code.trim(),[sealed,kind,code])
  const artifact=useMemo<CodeArtifact|null>(()=>kind&&fits ? explicitArtifact??{kind,code,id,name:artifactTitle(kind,code)} : null,[kind,fits,code,id,explicitArtifact])
  const writing=Boolean(kind&&loading&&!sealed)
  const previewing=artifact&&(mode==='auto'||requested)&&!sourceOnly
  const raster=useRenderedSVG(code,Boolean(previewing&&kind==='svg'))
  useEffect(()=>{
    if(!sealed || firstSeal.current)return
    firstSeal.current=true
    if(artifact?.kind==='html'&&live&&mode==='auto'&&autoOpen)openCodePreviewOnce(artifact,autoOpenKey)
  },[sealed,artifact,live,mode,autoOpen,autoOpenKey])
  const isMermaid = infostring.trim().toLowerCase() === 'mermaid'
  const rerender = useReducer((n: number) => n + 1, 0)[1]
  const lang = getHighlightLang(infostring)
  const loaded = lang !== null && isHighlightLoaded(lang)
  const needsSource=!writing && (!previewing || (kind==='svg' && raster?.failed))
  useEffect(() => {
    if (!needsSource || lang===null || loaded) return
    let unmounted=false
    loadHighlight(lang).then(()=>{if(!unmounted)rerender()})
    return ()=>{unmounted=true}
  },[lang,loaded,needsSource,rerender])
  const highlighted=useMemo(()=>{
    if(!needsSource || code.length>125_000)return null
    const name=lang!==null&&loaded ? lang : 'plaintext'
    return Prism.highlight(code,Prism.languages[name],name)
  },[code,lang,loaded,needsSource])
  const body=highlighted===null ? <pre>{code}</pre> : <pre dangerouslySetInnerHTML={{__html:highlighted}}/>
  const sourceAction=()=>{if(artifact)openCodePreview(artifact,'source')}
  const render=()=>{
    if(!artifact)return
    setSourceOnly(false)
    setRequested(true)
    if(artifact.kind==='html')openCodePreview(artifact)
  }
  if(kind){
    const name=artifact?.name??kind.toUpperCase()
    const imageReady=previewing&&kind==='svg'&&raster?.svg
    return <div className={artifactStyles.card} data-testid="code-artifact" data-render-id={artifact?.renderRef?.id} data-render-revision={artifact?.renderRef?.revision} data-kind={kind} data-state={
      writing?'writing':previewing&&kind==='svg'&&!raster?'rendering':imageReady?'image':
      previewing&&kind==='html'?'ready':'source'}>
      <div className={artifactStyles.head}>
        <div className={artifactStyles.heading}><span className={artifactStyles.tag}>{kind.toUpperCase()}</span><strong title={name}>{name}</strong></div>
        <div className={artifactStyles.actions}>
          {artifact && !imageReady && !raster?.failed && <ArtifactButton onClick={render}>{t('codePreview')}</ArtifactButton>}
          {imageReady && <ArtifactButton onClick={()=>setSourceOnly(true)}>{t('codeSource')}</ArtifactButton>}
          {artifact && <ArtifactButton onClick={sourceAction}>{t('codeViewSource')}</ArtifactButton>}
          <CodeShare code={code} language={infostring} svg={imageReady||undefined} disabled={writing} />
        </div>
      </div>
      {writing ? <div className={artifactStyles.writing}>
        <span role="status">{t('codeWriting')}</span>
        <pre aria-label={kind.toUpperCase()}>{code.split(/\r?\n/u).slice(-6).join('\n').slice(-700)}<span aria-hidden="true" className={artifactStyles.cursor}/></pre>
      </div> : previewing&&kind==='html' ? null : imageReady ?
        <img src={svgImageURL(imageReady)} alt={t('codeSVGImage')} className={artifactStyles.svgImage} /> :
        previewing&&kind==='svg'&&!raster ? <CodeDots label={t('codeRendering')} /> :
        <div className="md-code-block">
          {raster?.failed && <p role="status" className={artifactStyles.status}>{t('codePreviewFailed')}</p>}
          {sealed&&!fits&&<p role="status" className={artifactStyles.status}>{t('codePreviewTooLarge')}</p>}
          {body}
        </div>}
    </div>
  }
  return <div className="md-code-block">
    <div className="md-code-block-banner"><div className={styles.container}>
      {isMermaid ? <div className="md-code-block-switch" aria-label={t('mermaidSwitchLabel')}>
        <button type="button" className={styles.button} aria-pressed={showDiagram} onClick={()=>setShowDiagram(true)}>{t('mermaidDiagram')}</button>
        <button type="button" className={styles.button} aria-pressed={!showDiagram} onClick={()=>setShowDiagram(false)}>{t('mermaidCode')}</button>
      </div> : <span className={styles.name}>{infostring}</span>}
      <CodeShare code={code} language={infostring} />
    </div></div>
    {isMermaid&&showDiagram ? <MermaidDiagram code={code} loading={loading} /> : body}
  </div>
})
