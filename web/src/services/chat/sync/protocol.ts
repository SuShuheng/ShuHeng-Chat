import {decodePlan} from '../agentPlan.js'
import { decodeDeliveryRefs, decodeRenderTrace, decodeRevisions, legacyRenderTrace } from '../renderArtifacts.js'
import type {SyncAsset} from '../db.js'
import type {Message, Session} from '../types.js'
import {normalizeSession,pathToMessage, getVisibleMessages} from '../branches.js'
import {createId} from '../../../utils/id.js'

export const intervalSeconds=[5,15,30,60,120,300] as const
export type Interval=typeof intervalSeconds[number]
export const tombstone='deleted'
export const safeId=(id:unknown):id is string=>typeof id==='string'&&/^[a-z0-9_-]{1,128}$/i.test(id)&&
  !['__proto__','prototype','constructor'].includes(id)
export const objectName=(value:unknown):value is string=>typeof value==='string'&&/^obj-[0-9a-f]{64}$/.test(value)
export type Manifest={version:1; revision:number; records:Record<string,string>}
export const initialManifest=():Manifest=>({version:1,revision:0,records:Object.create(null)})
export const parseManifest=(x:unknown):Manifest=>{
  if(!x||typeof x!=='object')throw Error('dav-format')
  const m=x as Manifest
  if(m.version!==1||!Number.isSafeInteger(m.revision)||m.revision<0||!m.records||
     typeof m.records!=='object'||Array.isArray(m.records)||Object.keys(m.records).length>50_000) throw Error('dav-format')
  const records:Record<string,string>=Object.create(null)
  for(const [id,ref] of Object.entries(m.records)){
    if(!safeId(id)||!(ref===tombstone||objectName(ref))) throw Error('dav-format')
    records[id]=ref
  }
  return {...m,records}
}
export const runs=(s:Session)=>s.messages.some(m=>m.role==='assistant'&&(m.status==='pending'||m.status==='streaming'))
export const safeSession=(s:Session):Session=>({
  ...s,
  messages:s.messages.map(m=>{
    if(m.role==='user')return {...m,files:m.files.map(f=>({...f,serverId:null,imageSizeChecked:undefined}))}
    const cleanJob=(j:NonNullable<typeof m.imageJob>)=>({...j,jobId:undefined,error:j.error?'image-operation-failed':undefined})
    return {
      ...m,chatRecovery:undefined,latestReminder:undefined,
      renderTrace:m.appToolTrace?legacyRenderTrace(m.appToolTrace):m.renderTrace,
      error:m.error?{kind:m.error.kind,message:'',status:m.error.status,retryable:m.error.retryable}:undefined,
      imageJob:m.imageJob&&cleanJob(m.imageJob),earlierImageJobs:m.earlierImageJobs?.map(cleanJob),
    }
  }),
})
export type WireRecord={version:1;session:Session; files:Record<string,SyncAsset>}
export const validAsset=(v:unknown):v is SyncAsset=>{
  if(!v||typeof v!=='object') return false
  const a=v as SyncAsset
  return Number.isSafeInteger(a.size)&&a.size>=0&&a.size<=160*1024*1024&&typeof a.type==='string'&&
   a.type.length<=160&&/^[a-z0-9.+/-]*$/i.test(a.type)&&Array.isArray(a.parts)&&a.parts.length<=480&&a.parts.every(objectName)
}
export const parseRecord=(value:unknown,id:string):WireRecord=>{
  if(!value||typeof value!=='object')throw Error('dav-format')
  const w=value as WireRecord,s=w.session
  if(w.version!==1||!s||(s.agentMode!==undefined&&s.agentMode!==true)||s.id!==id||!safeId(s.id)||typeof s.title!=='string'||s.title.length>320||
     !Number.isFinite(s.createdAt)||!Number.isFinite(s.updatedAt)||!Array.isArray(s.messages)||s.messages.length>25000||
     !w.files||typeof w.files!=='object'||Array.isArray(w.files)||
     (s.branch&&(!safeId(s.branch.parentSessionId)||s.branch.parentSessionId===id)))throw Error('dav-format')
  const ids=new Set<string>(), referencedFiles=new Set<string>()
  for(const m of s.messages) {
    if(!m||!safeId(m.id)||ids.has(m.id)||!Number.isFinite(m.createdAt))throw Error('dav-format')
    ids.add(m.id)
    if(m.role==='user'){
      if(typeof m.content!=='string'||!Array.isArray(m.files))throw Error('dav-format')
      for(const f of m.files){
        if(!f||!safeId(f.id)||typeof f.name!=='string'||!Number.isFinite(f.size)||typeof f.mimeType!=='string')throw Error('dav-format')
        referencedFiles.add(f.id)
      }
    }else{
      if(m.role!=='assistant'||!Array.isArray(m.blocks)||!['stopped','done','error'].includes(m.status) ||
         (m.agentPlan!==undefined && (!decodePlan(m.agentPlan)||
           (m.agentPlan.phase!=='done'&&m.agentPlan.phase!=='interrupted'))) ||
         (m.artifactTools!==undefined && m.artifactTools!==true) ||
         (m.renderRevisions!==undefined && !decodeRevisions(m.renderRevisions)) ||
         (m.renderTrace!==undefined && !decodeRenderTrace(m.renderTrace)) ||
         (m.appToolTrace!==undefined && !decodeRenderTrace(m.appToolTrace)) ||
         (m.deliveryRefs!==undefined && !decodeDeliveryRefs(m.deliveryRefs))) throw Error('dav-format')
    }
  }
  for(const [fid,asset] of Object.entries(w.files))if(!referencedFiles.has(fid)||!validAsset(asset))throw Error('dav-format')
  return w
}
const semantic=(m:Message)=>{
  const {selectedChildId:_,...data}=m
  return JSON.stringify(data.role==='assistant'&&data.appToolTrace?{...data,renderTrace:undefined}:data)
}
export const sameMessages=(a:Session,b:Session)=>
  a.agentMode===b.agentMode&&a.messages.length===b.messages.length&&a.messages.every((m,i)=>semantic(m)===semantic(b.messages[i]))
/** A remote overwrite of the same card in the exact same conversation is
 * not a second conversation. Ordinary concurrent turns still fork. */
export function sameConversationWithDifferentCards(a:Session,b:Session):boolean {
  if(a.agentMode!==b.agentMode||a.messages.length!==b.messages.length)return false
  let changed=false
  const stripCard=(m:Message)=>{
    if(m.role==='user')return m
    const {renderRevisions:_,...base}=m
    return base
  }
  for(let i=0;i<a.messages.length;i++){
    const left=a.messages[i]!,right=b.messages[i]!
    if(semantic(left)===semantic(right))continue
    if(semantic(stripCard(left))!==semantic(stripCard(right)))return false
    // A legacy chain may have been collapsed, but card identity and kind
    // must still exist in both conversations (not a creation/deletion).
    changed=true
  }
  if(!changed)return false
  const declared=(s:Session)=>[...new Set(s.messages.flatMap(m=>m.role==='assistant'?
    (m.renderRevisions??[]).filter(row=>row.revision===1).map(row=>m.id+':'+row.kind+':'+row.id):[]))].sort().join()
  return declared(a)===declared(b)
}
export const conflictCopy=(local:Session,remote?:Session):Session=>{
  const shared=new Set((remote?.messages??[]).map(m=>m.id))
  // Pick the common ancestor before the first divergent turn, not a copy of
  // another device's reply. Retain the complete local graph in the branch.
  const normalized=normalizeSession(local)
  const active=getVisibleMessages(normalized)
  const common=active.findLast(m=>shared.has(m.id))
  const anchor=common&&pathToMessage(normalized,common.id).every(m=>shared.has(m.id))?common.id:undefined
  return {
    ...normalized,id:createId(),updatedAt:Date.now(),
    // This metadata is rendered as a localized recovery label by the sidebar.
    ...(!remote ? {syncRecovered:true,branch:undefined} : {branch:{
      parentSessionId:remote.id,fromMessageId:anchor,inheritedCount:anchor?active.findIndex(m=>m.id===anchor)+1:0,
    }}),
  }
}
