import { safeSession, sameConversationWithDifferentCards, sameMessages } from './protocol.js'
import type {Session} from '../types.js'
import * as db from '../db.js'
import {sendNativeMessage} from '../../api/nativeBridge.js'
import {conflictCopy,initialManifest,runs,tombstone} from './protocol.js'
import {readRecord,writeRecord,type Hooks} from './engine.js'
import {prepareJournalChange,publishJournalChange,pullJournal,JournalEventFault,type JournalWire} from './journalExchange.js'
import {reduceJournal,type JournalChange} from './journalMerge.js'
import {base64,downloadAsset,nativeDav,unbase64,type Dav} from './transport.js'

export function makeJournalWire(scope:string,dav:Dav):JournalWire{
  return {
    list:()=>sendNativeMessage({op:'chatSyncJournalList',scope}) as Promise<string[]>,
    read:async name=>{
      const r=await dav.get(name)
      if(r.code===404)return undefined
      if(r.code!==200)throw Error('dav-read')
      if(r.eventCorrupt||r.body===undefined)throw new JournalEventFault()
      try{return unbase64(r.body)}
      catch{throw new JournalEventFault()}
    },
    write:async (name,bytes)=>{
      const r=await dav.put(name,bytes)
      if(![200,201,204,412].includes(r.code))throw Error('dav-write')
    },
    tag:bytes=>sendNativeMessage({op:'chatSyncJournalTag',scope,body:base64(bytes)}) as Promise<string>,
  }
}

export class JournalSyncEngine {
  private readonly dav:Dav
  private readonly wire:JournalWire
  private readonly refreshPending=new Set<string>()
  private readonly retry=new Set<string>()
  private readonly cache:ReturnType<typeof db.journalCache>
  constructor(private readonly scope:string,private readonly hooks:Hooks){
    const native=nativeDav(scope)
    this.dav={...native,put:(...args)=>{
      if(!this.hooks.keepGoing())return Promise.reject(Error('dav-busy'))
      return native.put(...args)
    }}
    this.wire=makeJournalWire(scope,this.dav)
    this.cache=db.journalCache(scope)
  }
  async manifest(){
    const result=await pullJournal(this.wire,this.cache,256,this.retry)
    const value=initialManifest()
    for(const [chat,{main,conflicts}] of result.views){
      if(result.blockedChats.has(chat)||(result.uncertain&&main.ref===tombstone))continue
      value.records[chat]=main.ref
      for(const c of conflicts)value.records[c.forkId]=c.ref
    }
    return {value,partial:result.partial}
  }
  private publish=async (row:Awaited<ReturnType<typeof db.journalOutbox>>[number])=>{
    if(!this.hooks.keepGoing()||!this.hooks.canApply(row.id))return
    this.hooks.commit()
    const result=await publishJournalChange(this.wire,row.event,async()=>{
      const data=JSON.parse(new TextDecoder().decode(row.event.bytes)) as JournalChange
      const item=await readRecord(this.dav,this.hooks.transfer,data.ref,row.id)
      for(const asset of Object.values(item.files)){
        // Verifies each dependent immutable part before the reference is announced.
        await downloadAsset(this.dav,asset,this.hooks.transfer)
      }
    },()=>this.hooks.keepGoing()&&this.hooks.canApply(row.id))
    await db.acknowledgeJournalEvent(this.scope,row.id,row.event.id,result)
    return result
  }
  private async refresh(){
    const ready=new Set([...this.refreshPending].filter(id=>this.hooks.canApply(id)))
    if(!ready.size)return
    await this.hooks.changed(ready)
    for(const id of ready)if(this.hooks.canApply(id))this.refreshPending.delete(id)
  }
  private async refreshed(id:string){
    this.refreshPending.add(id)
    await this.refresh()
  }
  async run(){
    if(!this.hooks.keepGoing())return
    await this.refresh()
    const pulled=await pullJournal(this.wire,this.cache,256,this.retry)
    const {blockedChats,uncertain}=pulled
    let partial=pulled.partial, cardConflict=false
    const local=await db.readSyncIndex(this.scope)
    const base=new Map(local.bases.map(x=>[x.id,x]))
    const marks=new Map(local.marks.map(x=>[x.id,x]))
    const summaries=new Map(local.summaries.map(x=>[x.id,x]))
    const known=new Map((await this.cache.load()).map(x=>[x.id,x]))
    const blocked=(id:string)=>{
      const forkSource=id.startsWith('sync-fork-')?known.get('evt-'+id.slice(10)):undefined
      return blockedChats.has(id)||Boolean(forkSource&&blockedChats.has(forkSource.chat))
    }
    const publishable=(id:string)=>{
      const parentSession=summaries.get(id)?.branch?.parentSessionId
      return !uncertain&&!blocked(id)&&(!parentSession||!blocked(parentSession))
    }
    // Do not overwrite an independent card-only remote edit even when the
    // local immutable outbox row was staged on a previous run (lost response).
    const compareHeads=async(id:string,session:Session,skip:ReadonlySet<string>)=>{
      const remote=pulled.views.get(id)
      if(!remote)return false
      for(const head of [remote.main,...remote.conflicts]){
        if(skip.has(head.id)||head.ref===tombstone)continue
        const incoming=(await readRecord(this.dav,this.hooks.transfer,head.ref,id)).session
        if(sameConversationWithDifferentCards(safeSession(session),safeSession(incoming))){
          partial=true;cardConflict=true;blockedChats.add(id);return true
        }
      }
      return false
    }
    const publishIfSafe=async(row:Awaited<ReturnType<typeof db.journalOutbox>>[number])=>{
      if(!publishable(row.id))return
      const event=JSON.parse(new TextDecoder().decode(row.event.bytes)) as JournalChange
      if(event.chat!==row.id||!Array.isArray(event.parents))throw Error('dav-format')
      const head=pulled.views.get(row.id)
      if(!known.has(row.event.id)&&event.ref!==tombstone&&head&&
        [head.main,...head.conflicts].some(other=>other.ref!==tombstone&&!event.parents.includes(other.id))){
        const staged=(await readRecord(this.dav,this.hooks.transfer,event.ref,row.id)).session
        if(await compareHeads(row.id,staged,new Set(event.parents)))return
      }
      if(event.parents.some(parent=>known.get(parent)?.chat!==row.id)){
        partial=true;blockedChats.add(row.id);return
      }
      try{
        const change=await this.publish(row)
        if(change)known.set(change.id,change)
      }catch(error){
        if(!(error instanceof JournalEventFault))throw error
        partial=true;blockedChats.add(row.id)
      }
    }
    const oldQueue=await db.journalOutbox(this.scope)
    for(const row of oldQueue)await publishIfSafe(row)
    if(!this.hooks.keepGoing())return
    const remaining=new Set((await db.journalOutbox(this.scope)).map(row=>row.id))
    let queued=0
    if(!uncertain)for(const id of new Set([...summaries.keys(),...marks.keys()])){
      if(!this.hooks.keepGoing())return
      if(!publishable(id)||remaining.has(id)||this.refreshPending.has(id)||!this.hooks.canApply(id))continue
      const mark=marks.get(id), prior=base.get(id)
      if(prior&&prior.stamp===mark?.stamp)continue
      const session=summaries.has(id)?await db.loadSession(id):undefined
      if(session&&runs(session)){await this.hooks.recover(session);continue}
      if(!session&&!mark?.deleted)continue
      // The incorporated revision is the parent, never an unseen remote
      // head. Only a verified projection may become an independent root.
      const parent=prior?.remote ? known.get(prior.remote) : undefined
      if(prior?.remote&&(!parent||(parent.chat!==id&&id!=='sync-fork-'+parent.id.slice(4)))){
        partial=true;blockedChats.add(id);continue
      }
      if(session&&await compareHeads(id,session,new Set(parent?.id?[parent.id]:[])))continue
      const ref=session?await writeRecord(this.scope,this.dav,session,new Set(),this.hooks.transfer,true):tombstone
      const event=await prepareJournalChange(this.wire,{chat:id,parents:parent?.chat===id?[parent.id]:[],ref})
      if(!this.hooks.keepGoing()||!this.hooks.canApply(id))continue
      if(await db.stageJournalEvent(this.scope,id,mark?.stamp,event))queued++
    }
    if(queued)for(const row of await db.journalOutbox(this.scope))
      if(!remaining.has(row.id))await publishIfSafe(row)
    if(!this.hooks.keepGoing())return

    const {views}=reduceJournal(await this.cache.load(),true)
    const next=await db.readSyncIndex(this.scope)
    const nextBase=new Map(next.bases.map(x=>[x.id,x]))
    const nextMarks=new Map(next.marks.map(x=>[x.id,x]))
    const nextPresent=new Set(next.summaries.map(x=>x.id))
    for(const [id,{main,conflicts}] of views){
      if(!this.hooks.keepGoing())return
      const eligible=()=>this.hooks.keepGoing()&&this.hooks.canApply(id)
      if(blocked(id)||!eligible()||(uncertain&&main.ref===tombstone))continue
      const before=nextBase.get(id), mark=nextMarks.get(id)
      if((nextPresent.has(id)||mark)&&(!before||before.stamp!==mark?.stamp))continue
      let parent:Session|undefined
      if(before?.remote!==main.id){
        if(main.ref===tombstone){
          if(await db.applySyncRecord(this.scope,id,mark?.stamp,main.id,{deleted:true},eligible))await this.refreshed(id)
          else continue
        }else{
          const record=await readRecord(this.dav,this.hooks.transfer,main.ref,id)
          parent=record.session
          if(before?.remote && conflicts.some(other=>other.id===before.remote) && nextPresent.has(id)){
            const local=await db.loadSession(id)
            if(local&&sameConversationWithDifferentCards(safeSession(local),safeSession(parent))){
              partial=true;cardConflict=true;continue
            }
          }
          if(parent.branch&&blocked(parent.branch.parentSessionId))continue
          if(!uncertain&&parent.branch&&views.get(parent.branch.parentSessionId)?.main.ref===tombstone)
            parent={...parent,branch:undefined,syncRecovered:true}
          if(await db.applySyncRecord(this.scope,id,mark?.stamp,main.id,{session:parent,files:record.files},eligible))await this.refreshed(id)
          else continue
        }
      }
      if(!uncertain&&main.ref!==tombstone&&before?.remote===main.id&&nextPresent.has(id)){
        parent=await db.loadSession(id)
        if(parent?.branch&&blocked(parent.branch.parentSessionId))continue
        if(parent?.branch&&views.get(parent.branch.parentSessionId)?.main.ref===tombstone){
          const recovered={...parent,branch:undefined,syncRecovered:true}
          if(await db.applySyncRecord(this.scope,id,mark?.stamp,main.id,{session:recovered},eligible)){
            parent=recovered;await this.refreshed(id)
          }else continue
        }
      }
      if(conflicts.length&&main.ref!==tombstone)parent??=await db.loadSession(id)
      for(const fork of conflicts){
        if(blocked(fork.forkId)||!this.hooks.canApply(fork.forkId)||views.has(fork.forkId)||nextPresent.has(fork.forkId)||nextBase.has(fork.forkId)||nextMarks.has(fork.forkId))continue
        const record=await readRecord(this.dav,this.hooks.transfer,fork.ref,id)
        if(parent&&sameMessages(safeSession(parent),safeSession(record.session)))continue
        if(parent&&sameConversationWithDifferentCards(safeSession(parent),safeSession(record.session))){
          partial=true;cardConflict=true;continue
        }
        const session={...conflictCopy(record.session,parent),id:fork.forkId,updatedAt:record.session.updatedAt}
        if(await db.applySyncRecord(this.scope,fork.forkId,undefined,fork.id,{session,files:record.files},()=>eligible()&&this.hooks.canApply(fork.forkId)))await this.refreshed(fork.forkId)
      }
    }
    return {partial,cardConflict}
  }
}
