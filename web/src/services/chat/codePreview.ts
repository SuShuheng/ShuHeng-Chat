import {create} from 'zustand'
import {diagnosticFeature} from '../diagnosticActions.js'

export type CodeArtifact = {id:string;kind:'html'|'svg';code:string;name:string;renderRef?:{id:string;sessionId:string;revision:number}}
type CodePane = 'tree'|'preview'
type CodeView = 'render'|'source'
export const useCodePreview = create<{
  preview:CodeArtifact|null; active:CodePane; view:CodeView; openSignal:number
}>(()=>({preview:null,active:'tree',view:'render',openSignal:0}))

export const openCodePreview = (preview:CodeArtifact,view:CodeView='render') =>
  useCodePreview.setState(state=>({preview,view,active:'preview',openSignal:state.openSignal+1}))
export const selectCodePane = (active:CodePane) =>
  useCodePreview.setState(state=>({active:active==='preview' && !state.preview ? 'tree' : active}))
export const selectCodeView = (view:CodeView) => useCodePreview.setState({view})
export const closeCodePreview = () => useCodePreview.setState({preview:null,active:'tree',view:'render'})

const renderKey='chat-demo:code-render-mode'
const openKey='chat-demo:code-auto-open-html'
const read=(key:string)=>{try{return localStorage.getItem(key)}catch{return null}}
const write=(key:string,value:string)=>{try{localStorage.setItem(key,value)}catch{/* session only */}}
export const useCodePreferences=create<{renderMode:'auto'|'manual';autoOpenHTML:boolean}>(()=>({
  renderMode:read(renderKey)==='manual'?'manual':'auto',autoOpenHTML:read(openKey)==='true',
}))
export const setCodeRenderMode=(renderMode:'auto'|'manual')=>{
  write(renderKey,renderMode);useCodePreferences.setState({renderMode});diagnosticFeature('codeRenderSettings')
}
export const setCodeAutoOpen=(autoOpenHTML:boolean)=>{
  write(openKey,String(autoOpenHTML));useCodePreferences.setState({autoOpenHTML});diagnosticFeature('codeRenderSettings')
}
export const artifactKind=(language:string):CodeArtifact['kind']|undefined => {
  const lang=language.trim().toLowerCase()
  return lang==='html' || lang==='htm' ? 'html' : lang==='svg' ? 'svg' : undefined
}
export const artifactTitle=(kind:CodeArtifact['kind'],source:string)=>{
  const match=/<title(?:\s+[^>]*)?>([^<]{1,160})<\/title\s*>/iu.exec(source)
  return match?.[1].replace(/[\s\p{Cc}]+/gu,' ').trim().slice(0,64) || kind.toUpperCase()
}

const openedAutomatically=new Set<string>()
export const openCodePreviewOnce=(artifact:CodeArtifact,onceKey=artifact.id)=>{
  if(openedAutomatically.has(onceKey))return
  if(openedAutomatically.size>=512)openedAutomatically.delete(openedAutomatically.values().next().value!)
  openedAutomatically.add(onceKey)
  openCodePreview(artifact)
}
