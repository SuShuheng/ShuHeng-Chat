import {create} from 'zustand'
import {isNative,sendNativeMessage} from '../../api/nativeBridge.js'
import * as db from '../db.js'
import {chatSyncCanApply,recoverSyncInterrupted,refreshSyncedSessions,useChatStore} from '../store.js'
import {ChatSyncEngine,type Hooks} from './engine.js'
import {JournalSyncEngine} from './journalEngine.js'
import {intervalSeconds,type Interval,tombstone} from './protocol.js'
import {downloadAsset,nativeDav} from './transport.js'

type Preferences={enabled:boolean;show:boolean;interval:Interval;scope?:string;journal:boolean}
const prefKey='deck-chat-sync-v1'
export const hasChatSync=isNative
const initial=():Preferences=>{
  try{
    const x=JSON.parse(localStorage.getItem(prefKey)??'{}') as Partial<Preferences>
    return {enabled:x.enabled===true&&x.journal===true&&typeof x.scope==='string',show:x.show!==false,
      interval:intervalSeconds.includes(x.interval as Interval)?x.interval as Interval:15,scope:x.scope,journal:x.journal===true}
  }catch{return {enabled:false,show:true,interval:15,journal:false}}
}
export type SyncPhase='idle'|'checking'|'upload'|'download'|'committing'|'synced'|'partial'|'offline'|'failed'
type State=Preferences&{phase:SyncPhase;connected:boolean;busy:boolean;bytes?:number;total?:number;last?:number;error?:string}
export const useChatSync=create<State>(()=>({...initial(),phase:'idle',connected:false,busy:false}))
let installed=false,running=false,queued=false,locked=false
let generation=0
let next:ReturnType<typeof setTimeout>|undefined
let engine:{scope:string;journal:boolean;client:ChatSyncEngine|JournalSyncEngine}|undefined
const cfg=()=>useChatSync.getState()
const update=useChatSync.setState
const enabled=(scope?:string,journal=cfg().journal,epoch=generation)=>hasChatSync&&cfg().enabled&&cfg().scope===scope&&cfg().journal===journal&&generation===epoch
const cancelTimer=()=>{clearTimeout(next);next=undefined}
const foreground=()=>document.visibilityState!=='hidden'
const errorCode=(e:unknown)=>{
  const message=e instanceof Error?e.message:String(e)
  return message.match(/dav-[a-z-]+/)?.[0]??'dav-unavailable'
}
const getEngine=(scope:string,journal=cfg().journal)=>{
  if(engine?.scope===scope&&engine.journal===journal)return engine.client
  const epoch=generation
  const hooks:Hooks={
    canApply:chatSyncCanApply,recover:recoverSyncInterrupted,changed:refreshSyncedSessions,
    keepGoing:()=>enabled(scope,journal,epoch),
    transfer:(phase,bytes,total)=>{if(enabled(scope,journal,epoch))update({phase,bytes,total,connected:true})},
    commit:()=>{if(enabled(scope,journal,epoch))update({phase:'committing',bytes:undefined,total:undefined,connected:true})},
  }
  const client=journal?new JournalSyncEngine(scope,hooks):new ChatSyncEngine(scope,nativeDav(scope),hooks)
  engine={scope,journal,client}
  return client
}
const arm=()=>{
  cancelTimer()
  if(cfg().enabled&&foreground())next=setTimeout(requestChatSync,cfg().interval*1000)
}
export const requestChatSync=()=>{
  if(!hasChatSync||!cfg().enabled||!cfg().journal||!cfg().scope||!foreground())return
  if(running||locked){queued=true;return}
  if(!useChatStore.getState().ready||useChatStore.getState().importingHistory){arm();return}
  cancelTimer()
  running=true;queued=false
  const scope=cfg().scope!,journal=cfg().journal,epoch=generation
  update({phase:'checking',busy:true,error:undefined,bytes:undefined,total:undefined})
  void (async()=>{
    let succeeded=false
    try {
      const result=await getEngine(scope,journal).run()
      if(enabled(scope,journal,epoch)){
        const partial=Boolean(result?.partial)
        update(partial
          ? {phase:'partial',connected:true,error:result?.cardConflict?'dav-card-conflict':'dav-journal-pending'}
          : {phase:'synced',connected:true,last:Date.now()})
        // Partial batches retry on the normal cadence to avoid spinning.
        succeeded=!partial
      }
    }catch(e){
      if(enabled(scope,journal,epoch)){
        const error=errorCode(e)
        update({phase:error==='dav-offline'?'offline':'failed',connected:false,error})
      }
    }finally{
      running=false
      update({busy:false,bytes:undefined,total:undefined})
      if((succeeded||epoch!==generation)&&queued&&foreground()&&cfg().enabled){
        queued=false
        queueMicrotask(requestChatSync)
      }else{queued=false;arm()}
    }
  })()
}
export const saveSyncPrefs=(p:Partial<Preferences>)=>{
  if(!hasChatSync)return
  const previous=cfg()
  const {enabled,interval,show,scope,journal}={...previous,...p}
  if(previous.enabled!==enabled||previous.scope!==scope||previous.journal!==journal){
    generation++;engine=undefined
    if(enabled&&running)queued=true
  }
  localStorage.setItem(prefKey,JSON.stringify({enabled,interval,show,scope,journal}))
  update({enabled,interval,show,scope,journal,...(!enabled&&{phase:'idle' as const,connected:false,error:undefined})})
  if(!enabled){cancelTimer();queued=false}
  else if(!running&&(p.enabled===true||p.interval!==undefined)){
    if(p.enabled===true)requestChatSync()
    else arm()
  }
}
export type SyncConnection={base?:string;directory?:string;user?:string;scope?:string;journal?:boolean;hasPassword?:boolean;hasRecovery?:boolean}
export const syncConnection=()=>sendNativeMessage({op:'chatSyncConfig'}) as Promise<SyncConnection>
export const revealSyncSecret=(scope:string,field:'password'|'recovery')=>sendNativeMessage({op:'chatSyncReveal',scope,field}) as Promise<string>
export const validateSyncConnection=async (input:{base:string;directory:string;user:string;password:string;recovery:string})=>{
  if(running||locked||cfg().enabled)throw Error('dav-busy')
  locked=true
  try{
    const result=await sendNativeMessage({op:'chatSyncConnect',...input}) as {scope:string;remote:boolean;journal?:boolean}
    if(!result.scope||!result.journal)throw Error('dav-not-configured')
    engine=undefined
    const [manifest,summaries]=await Promise.all([getEngine(result.scope,result.journal===true).manifest(),db.loadSessionSummaries()])
    return {...result,partial:'partial' in manifest&&manifest.partial,remoteCount:Object.values(manifest.value.records).filter(v=>v!==tombstone).length,localCount:summaries.length}
  }catch(e){throw Error(errorCode(e))}
  finally{locked=false}
}

export async function changeSyncEndpoint(input:{base:string;directory:string;user:string},reuseOnNewOrigin:boolean){
  const {scope,enabled,journal}=cfg()
  if(!scope||!enabled||!journal||locked)throw Error('dav-busy')
  locked=true
  cancelTimer()
  try{
    // Let the previous authorized sync finish before rebinding the native bridge.
    const deadline=Date.now()+30_000
    while(running){
      if(Date.now()>=deadline)throw Error('dav-busy')
      await new Promise(resolve=>setTimeout(resolve,80))
    }
    if(!cfg().enabled||cfg().scope!==scope)throw Error('dav-busy')
    const result=await sendNativeMessage({op:'chatSyncConnect',...input,password:'',recovery:'',
      replacingScope:scope,reuseOnNewOrigin}) as {scope:string;journal?:boolean}
    if(!result.scope||!result.journal)throw Error('dav-not-configured')
    saveSyncPrefs({scope:result.scope,journal:true,enabled:true})
  }catch(e){throw Error(errorCode(e))}
  finally{locked=false;requestChatSync()}
}

export const installChatSync=()=>{
  if(!hasChatSync||installed)return
  installed=true
  db.setSyncFileLoader(async (scope,asset)=>{
    if(!enabled(scope))throw Error('dav-not-configured')
    // Original downloads explicitly requested by the viewer are not an
    // additional write/sync task and do not reset the sidebar progress.
    return downloadAsset(nativeDav(scope),asset,()=>{})
  })
  let dirtyTimer:ReturnType<typeof setTimeout>|undefined
  window.addEventListener('deck-chat-sync-dirty',()=>{
    clearTimeout(dirtyTimer)
    dirtyTimer=setTimeout(requestChatSync,350)
  })
  window.addEventListener('online',requestChatSync)
  document.addEventListener('visibilitychange',()=>foreground()?requestChatSync():cancelTimer())
  useChatStore.subscribe((now,prev)=>{
    if(now.ready&&(!prev.ready||prev.importingHistory&&!now.importingHistory))requestChatSync()
  })
  if(useChatStore.getState().ready)requestChatSync()
}
