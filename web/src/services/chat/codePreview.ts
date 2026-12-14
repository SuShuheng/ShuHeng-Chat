import {isNative,onPreviewEvicted,sendNativeMessage} from '../api/nativeBridge.js'
import {create} from 'zustand'
import {diagnosticFeature} from '../diagnosticActions.js'

export type CodeArtifact = {id:string;kind:'html'|'svg';code:string;name:string;renderRef?:{id:string;sessionId:string};reader?:true;agentOpen?:true;pendingRevision?:number;copy?:true}
type CodePane = 'tree'|'preview'
type CodeView = 'render'|'source'
export const useCodePreview = create<{
  calls:number;target?:CodeArtifact; browserOpen:boolean; tabs:CodeArtifact[]; sessionId:string|null;agentMode:boolean
  states:Record<string,PageStatus>
  preview:CodeArtifact|null; active:CodePane; view:CodeView; openSignal:number
}>(()=>({calls:0,browserOpen:false,tabs:[],sessionId:null,agentMode:false,states:{},target:undefined,preview:null,active:'tree',view:'render',openSignal:0}))

export type PageStatus='loading'|'running'|'paused'|'evicted'|'error'|'source'|'offline'
export function pageStatus(page:CodeArtifact,status:PageStatus){
  const state=useCodePreview.getState()
  if(!state.tabs.includes(page)||state.states[page.id]===status)return
  useCodePreview.setState({states:{...state.states,[page.id]:status}})
}
const previewTokens=new WeakMap<CodeArtifact,string>()
export function browserToken(tab:CodeArtifact){
  if(!previewTokens.has(tab))previewTokens.set(tab,
    Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join(''))
  return previewTokens.get(tab)!
}
export const forgetBrowserToken=(tab:CodeArtifact)=>previewTokens.delete(tab)
onPreviewEvicted((id,token)=>{
  const state=useCodePreview.getState()
  const page=state.agentMode?state.tabs.find(t=>t.id===id):undefined
  if(!page||previewTokens.get(page)!==token)return
  forgetBrowserToken(page)
  pageStatus(page,'evicted')
})
export const dropSurface=(id:string)=>{
  if(isNative)void sendNativeMessage({op:'codePreviewReset',id}).catch(()=>{})
}
export function openCodePreview(page:CodeArtifact,view:CodeView='render',background=false){
  const state=useCodePreview.getState()
  if(page.renderRef&&page.renderRef.sessionId!==state.sessionId)return
  if(!state.agentMode){
    if(state.preview&&state.preview.id!==page.id)dropSurface(state.preview.id)
    useCodePreview.setState({tabs:[page],states:{},preview:page,view,active:'preview',openSignal:state.openSignal+1})
    return
  }
  // Update linked copies immediately, including an edit made mid-turn before persistence.
  if(page.renderRef&&!page.copy){
    for(const sibling of state.tabs){
      if(!sibling.copy||sibling.renderRef?.id!==page.renderRef.id||sibling.code===page.code)continue
      if(!page.pendingRevision&&sibling.pendingRevision)continue
      dropSurface(sibling.id)
      const next={...sibling,code:page.code,name:page.name,pendingRevision:page.pendingRevision}
      useCodePreview.setState(s=>({tabs:s.tabs.map(t=>t===sibling?next:t),preview:s.preview===sibling?next:s.preview,
        states:{...s.states,[next.id]:'source' as const}}))
    }
  }
  const old=useCodePreview.getState().tabs.find(t=>t.id===page.id)
  const same=old&&old.code===page.code
  const preview=same?old:page
  if(old&&!same)dropSurface(old.id)
  const latest=useCodePreview.getState()
  const tabs=old?latest.tabs.map(t=>t===old?preview:t):[...latest.tabs,preview]
  const states={...latest.states}
  if(!same)states[page.id]=view==='source'?'source':'loading'
  if(background){
    useCodePreview.setState({tabs,states,preview:latest.preview&&latest.preview!==old?latest.preview:preview})
    return
  }
  useCodePreview.setState({tabs,states,preview,view,active:'preview',openSignal:state.openSignal+1})
}
export function openInteractiveCopy(page:CodeArtifact){
  const state=useCodePreview.getState()
  if(!state.agentMode||page.reader||page.kind!=='html'||!state.tabs.includes(page))return
  const id='copy-'+Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('')
  // Same source feed, entirely new native runtime; never clone page memory or replay actions.
  openCodePreview({...page,id,copy:true,agentOpen:undefined})
}
export function closeCodePreview(id=useCodePreview.getState().preview?.id){
  if(!id)return
  const state=useCodePreview.getState(),tabs=state.tabs.filter(t=>t.id!==id)
  const states={...state.states};delete states[id]
  dropSurface(id)
  const preview=state.preview?.id===id?tabs.at(-1)??null:state.preview
  useCodePreview.setState({tabs,states,preview,browserOpen:!!preview&&state.browserOpen,...(state.preview?.id===id&&{view:'render' as const,active:preview?state.active:'tree' as const})})
}
// Scope every window, not just the foreground one, to the active conversation.
// When a revision changes the obsolete runtime is stopped even if its tab is hidden.
export function reconcilePages(sessionId:string|null,agentMode:boolean,cards:ReadonlyMap<string,{source:string;title?:string;revision:number;kind:'html'|'svg'}>,busy:boolean){
  const state=useCodePreview.getState()
  if(sessionId!==state.sessionId||agentMode!==state.agentMode){
    for(const t of state.tabs)dropSurface(t.id)
    useCodePreview.setState({sessionId,agentMode,browserOpen:false,tabs:[],states:{},target:undefined,preview:null,active:'tree',view:'render'})
    return
  }
  for(const t of state.tabs){
    if(!t.renderRef)continue
    const card=cards.get(t.renderRef.id)
    if(!card){if(!busy)closeCodePreview(t.id);continue}
    if(busy&&t.pendingRevision!==undefined&&t.pendingRevision>card.revision)continue
    const name=card.title??artifactTitle(card.kind,card.source)
    if(t.code===card.source&&t.name===name)continue
    const next={...t,code:card.source,name,pendingRevision:undefined}
    if(t.code!==card.source)dropSurface(t.id)
    useCodePreview.setState(s=>({tabs:s.tabs.map(x=>x===t?next:x),preview:s.preview===t?next:s.preview,
      ...(t.code!==card.source&&{states:{...s.states,[t.id]:s.preview===t?'loading' as const:'source' as const}})}))
  }
}
export const showBrowser=(open:boolean)=>useCodePreview.setState(s=>({
  browserOpen:open&&s.agentMode&&!!s.preview,...(open&&{active:'preview' as const})
}))
export const selectCodePane = (active:CodePane) =>
  useCodePreview.setState(state=>({active:active==='preview' && !state.preview ? 'tree' : active}))
export const selectCodeView = (view:CodeView) => useCodePreview.setState({view})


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
  openCodePreview(artifact,'render',useCodePreview.getState().agentMode)
}
