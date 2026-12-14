import { sameConversationWithDifferentCards } from './protocol.js'
import type {Session} from '../types.js'
import * as db from '../db.js'
import { conflictCopy, initialManifest, objectName, parseManifest, parseRecord, runs, safeSession, sameMessages, tombstone, validAsset,
  type Manifest,type WireRecord } from './protocol.js'
import {base64,unbase64,deserialize,serialize,downloadAsset,getObject,uploadAsset,putObject,type Dav,type Transfer} from './transport.js'

export type SyncRunResult={partial:boolean;cardConflict:boolean}
export type Hooks={
  canApply:(id:string)=>boolean
  recover:(session:Session)=>Promise<void>
  changed:(ids:ReadonlySet<string>)=>Promise<void>
  transfer:Transfer
  commit:()=>void
  keepGoing:()=>boolean
}
const embedded='$shChatBlobV1'
const remoteAssetCacheLimit=4096
const objectTextLimit=5*1024*1024

const encodeEmbedded=async (input:unknown,put:(b:Blob)=>Promise<db.SyncAsset>,depth=0):Promise<unknown>=>{
  if(typeof input==='string'&&/^data:[a-z0-9.+/-]+;base64,/i.test(input)&&input.length>512){
    const comma=input.indexOf(',')
    return {[embedded]:await put(new Blob([unbase64(input.slice(comma+1))],{type:input.slice(5,comma-7)}))}
  }
  if(depth>75)throw Error('dav-format')
  if(Array.isArray(input)){
    const out:unknown[]=[]
    for(const value of input)out.push(await encodeEmbedded(value,put,depth+1))
    return out
  }
  if(input&&typeof input==='object'){
    const out:Record<string,unknown>=Object.create(null)
    for(const [k,v] of Object.entries(input)) if(v!==undefined)out[k]=await encodeEmbedded(v,put,depth+1)
    return out
  }
  return input
}
const decodeEmbedded=async (input:unknown,read:(a:db.SyncAsset)=>Promise<Blob>,depth=0):Promise<unknown>=>{
  if(depth>75)throw Error('dav-format')
  if(Array.isArray(input)){
    const out:unknown[]=[]
    for(const value of input)out.push(await decodeEmbedded(value,read,depth+1))
    return out
  }
  if(input&&typeof input==='object'){
    const entries=Object.entries(input)
    if(entries.length===1&&entries[0][0]===embedded){
      const a=entries[0][1] as unknown
      if(!validAsset(a))throw Error('dav-format')
      const b=await read(a)
      return 'data:'+b.type+';base64,'+base64(new Uint8Array(await b.arrayBuffer()))
    }
    const out:Record<string,unknown>=Object.create(null)
    for(const [k,v] of entries)out[k]=await decodeEmbedded(v,read,depth+1)
    return out
  }
  return input
}
export const writeRecord=async (scope:string,dav:Dav,s:Session,seen:Set<string>,transfer:Transfer,strict=false)=>{
  const session=safeSession(s)
  const files:Record<string,db.SyncAsset>=Object.create(null)
  const blobCache=new Map<string,db.SyncAsset>()
  for(const message of session.messages)if(message.role==='user')for(const file of message.files){
    if(files[file.id])continue
    const ref=await db.lookupSyncFile(file.id)
    if(ref?.scope===scope) files[file.id]=ref.asset
    else {
      const blob=await db.loadLocalFile(file.id)
      if(blob) files[file.id]=await uploadAsset(dav,blob,seen,transfer)
      else if(ref||strict) throw Error('dav-original-unavailable')
    }
  }
  const object=await encodeEmbedded({version:1,session,files},async b=>{
    // Object names are keyed hashes; the in-pass cache avoids duplicate
    // bridge transfers for image sources referenced by several tool steps.
    const chunks:string[]=[]
    const size=384*1024
    for(let i=0;i<b.size;i+=size)chunks.push(await dav.name(new Uint8Array(await b.slice(i,i+size).arrayBuffer())))
    const key=b.type+':'+chunks.join('|')
    let existing=blobCache.get(key)
    if(!existing){
      existing=await uploadAsset(dav,b,seen,transfer)
      if(blobCache.size<remoteAssetCacheLimit)blobCache.set(key,existing)
    }
    return existing
  })
  const bytes=serialize(object)
  if(bytes.length>160*1024*1024)throw Error('dav-size')
  if(bytes.length>objectTextLimit){
    const record=await uploadAsset(dav,new Blob([bytes],{type:'application/json'}),seen,transfer)
    return putObject(dav,serialize({record}),seen)
  }
  transfer('upload',0,bytes.length)
  const name=await putObject(dav,bytes,seen)
  transfer('upload',bytes.length,bytes.length)
  return name
}

export async function readRecord(dav:Dav,transfer:Transfer,ref:string,id:string):Promise<WireRecord>{
    transfer('download')
    let value=deserialize(await getObject(dav,ref))
    if(value&&typeof value==='object'&&Object.keys(value).length===1&&'record' in value){
      if(!validAsset(value.record)||value.record.type!=='application/json')throw Error('dav-format')
      const record=await downloadAsset(dav,value.record,transfer)
      value=deserialize(new Uint8Array(await record.arrayBuffer()))
    }
    // Validate metadata before fetching any embedded images.
    parseRecord(value,id)
    return parseRecord(await decodeEmbedded(value,a=>downloadAsset(dav,a,transfer)),id)
  }


export class ChatSyncEngine {
  private cache?:{etag:string; manifest:Manifest}
  constructor(private readonly scope:string,private readonly dav:Dav,private readonly hooks:Hooks){}
  async manifest():Promise<{value:Manifest;etag?:string}>{
    const result=await this.dav.get('state.json',this.cache?.etag)
    if(result.code===304&&this.cache)return {value:this.cache.manifest,etag:this.cache.etag}
    if(result.code===404){
      if(this.cache)throw Error('dav-state-missing')
      return {value:initialManifest()}
    }
    if(result.code!==200||!result.etag||result.body===undefined)throw Error('dav-read')
    const manifest=parseManifest(deserialize(unbase64(result.body)))
    if(this.cache&&manifest.revision<this.cache.manifest.revision)throw Error('dav-state-missing')
    this.cache={etag:result.etag,manifest}
    return {value:manifest,etag:result.etag}
  }


  async run():Promise<SyncRunResult|undefined>{
    const uploaded=new Set<string>()
    for(let attempt=0;attempt<7;attempt++){
      if(!this.hooks.keepGoing())return
      const {value:remote,etag}=await this.manifest()
      const idx=await db.readSyncIndex(this.scope)
      const marks=new Map(idx.marks.map(x=>[x.id,x]))
      const bases=new Map(idx.bases.map(x=>[x.id,x]))
      const present=new Set(idx.summaries.map(x=>x.id))
      const ids=new Set([...Object.keys(remote.records),...present,...marks.keys()])
      const next:Manifest={version:1,revision:remote.revision+1,records:Object.assign(Object.create(null),remote.records)}
      const downloading:Array<{id:string; stamp?:string; ref:string; change?:Parameters<typeof db.applySyncRecord>[4]}>=[]
      const publishing:Array<{id:string; stamp?:string; ref:string}>=[]
      let cardConflict=false
      for(const id of ids){
        if(!this.hooks.keepGoing())return
        if(!this.hooks.canApply(id))continue
        const entry=marks.get(id), base=bases.get(id), ref=remote.records[id]
        const stamp=entry?.stamp
        const localDeleted=entry?.deleted===true
        const remoteChanged=ref!==undefined&&ref!==base?.remote
        const localChanged=(localDeleted||present.has(id))&&(!base||base.stamp!==stamp)
        if((!ref&&base?.remote)||(ref&&ref!==tombstone&&!objectName(ref)))throw Error('dav-state-missing')
        if(ref&&base?.staged?.ref===ref){
          // The remote accepted this device's previous revision, even if
          // network loss prevented a response. Never fork our own snapshot.
          await db.noteSyncCommit(this.scope,id,base.staged.stamp,ref)
          continue
        }
        if(!remoteChanged&&!localChanged)continue
        const local=present.has(id)?await db.loadSession(id):undefined
        if(local&&runs(local)){await this.hooks.recover(local);continue}
        if(remoteChanged){
          if(ref===tombstone){
            downloading.push({id,stamp,ref,change:local?{deleted:true,...(localChanged&&{fork:conflictCopy(local)})}:undefined})
          }else{
            const remoteRecord=await readRecord(this.dav,this.hooks.transfer,ref,id)
            const row=safeSession(remoteRecord.session)
            const orphan=!!row.branch&&remote.records[row.branch.parentSessionId]===tombstone
            if(orphan){row.branch=undefined;row.syncRecovered=true}
            const files=remoteRecord.files
            if(localDeleted&&localChanged){
              downloading.push({id,stamp,ref,change:{fork:conflictCopy(row),files,retainDirty:true}})
            }else{
              const diverged=local&&localChanged&&!sameMessages(safeSession(local),row)
              if(diverged&&sameConversationWithDifferentCards(safeSession(local),row)){
                // Keep both devices' content intact; do not advance the base
                // or publish a stale replacement without a new decision.
                cardConflict=true;continue
              }
              downloading.push({id,stamp,ref,change:{session:row,files,retainDirty:orphan,...(diverged&&{fork:conflictCopy(local,row)})}})
            }
          }
        } else if(localChanged) {
          if(local?.branch&&remote.records[local.branch.parentSessionId]===tombstone){
            downloading.push({id,stamp,ref:tombstone,change:{deleted:true,fork:conflictCopy(local),retainDirty:true}})
            continue
          }
          if(localDeleted){
            // Tombstones on an enrolled library prevent resurrection even if
            // deletion raced the first publish on another device.
            next.records[id]=tombstone
            publishing.push({id,stamp,ref:tombstone})
          }else if(local) {
            try{
              const object=await writeRecord(this.scope,this.dav,local,uploaded,this.hooks.transfer)
              next.records[id]=object
              publishing.push({id,stamp,ref:object})
            }catch(error){
              // Re-throw: partially staged objects are immutable and do not
              // publish a partial session or suppress the local pending row.
              throw error
            }
          }
        }
      }
      const refresh=new Set<string>()
      for(const entry of downloading){
        if(!this.hooks.keepGoing())return
        if(!this.hooks.canApply(entry.id))continue
        if(await db.applySyncRecord(this.scope,entry.id,entry.stamp,entry.ref,entry.change)){
          if(entry.change)refresh.add(entry.id)
          if(entry.change?.fork)refresh.add(entry.change.fork.id)
        }
      }
      await this.hooks.changed(refresh)
      if(!this.hooks.keepGoing())return
      if(!publishing.length&&etag)return {partial:cardConflict,cardConflict}
      await db.stageSyncCommit(this.scope,publishing)
      if(!this.hooks.keepGoing())return
      this.hooks.commit()
      const write=await this.dav.put('state.json',serialize(next),etag)
      if(write.code===412){ continue }
      if(![200,201,204].includes(write.code))throw Error('dav-write')
      if(write.etag)this.cache={etag:write.etag,manifest:next}
      for(const p of publishing)await db.noteSyncCommit(this.scope,p.id,p.stamp,p.ref)
      return {partial:cardConflict,cardConflict}
    }
    throw Error('dav-busy')
  }
}
