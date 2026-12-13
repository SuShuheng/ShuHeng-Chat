import {reduceJournal,type JournalChange} from './journalMerge.js'

type ChangeBody=Omit<JournalChange,'id'>
export type PreparedJournalChange={id:string;bytes:Uint8Array}
export interface JournalWire {
  list():Promise<string[]>
  read(name:string):Promise<Uint8Array|undefined>
  write(name:string,bytes:Uint8Array):Promise<void>
  // The real adapter derives the 256-bit tag from the library key; this
  // binds the canonical plaintext to the file before it can be applied.
  tag(bytes:Uint8Array):Promise<string>
}
export interface JournalCache {
  load():Promise<ReadonlyArray<JournalChange>>
  // The per-library cache is a growing, durable set, not the latest listing.
  add(rows:ReadonlyArray<JournalChange>):Promise<void>
}
const validEvent=(s:string)=>/^evt-[0-9a-f]{64}$/.test(s)
const codec=new TextEncoder()
const decode=new TextDecoder('utf-8',{fatal:true})
const eventLimit=12*1024

function canonical(row:ChangeBody){
  return codec.encode(JSON.stringify({chat:row.chat,parents:[...row.parents].sort(),ref:row.ref}))
}
async function named(wire:JournalWire,bytes:Uint8Array){
  const id='evt-'+await wire.tag(bytes)
  if(!validEvent(id))throw Error('dav-format')
  return id
}

export async function prepareJournalChange(wire:JournalWire,row:ChangeBody):Promise<PreparedJournalChange>{
  const bytes=canonical(row)
  const id=await named(wire,bytes)
  // Validate identity, parents and reference before persisting an outbox row.
  setFromBody(id,bytes)
  return {id,bytes}
}
function setFromBody(id:string,bytes:Uint8Array):JournalChange{
  if(!validEvent(id)||bytes.length>eventLimit)throw Error('dav-format')
  const row=JSON.parse(decode.decode(bytes)) as ChangeBody
  if(!row||typeof row!=='object'||!Array.isArray(row.parents))throw Error('dav-format')
  const full={...row,id}
  if(decode.decode(canonical(full))!==decode.decode(bytes))throw Error('dav-format')
  reduceJournal([full])
  return full
}
export class JournalEventFault extends Error {
  constructor(){super('dav-journal-event')}
}
async function verify(wire:JournalWire,id:string,data:Uint8Array){
  // Key/tag bridge failures are not record-local and must propagate.
  if(data.length>eventLimit||await named(wire,data)!==id)throw new JournalEventFault()
  try{return setFromBody(id,data)}
  catch{throw new JournalEventFault()}
}

// Outbox persists Prepared before calling publish. It must not regenerate an
// event's parents following a lost response or a fresh remote enumeration.
export async function publishJournalChange(wire:JournalWire,record:PreparedJournalChange,verifyDependencies:()=>Promise<void>,allowed:()=>boolean=()=>true){
  const {id,bytes}=record
  const row=await verify(wire,id,bytes)
  const existing=await wire.read(id)
  if(existing!==undefined)return verify(wire,id,existing)
  if(row.ref!=='deleted')await verifyDependencies()
  if(!allowed())throw Error('dav-busy')
  try{await wire.write(id,bytes)}
  catch(error){
    const landed=await wire.read(id).catch(()=>undefined)
    if(landed!==undefined)return verify(wire,id,landed)
    throw error
  }
  const confirmation=await wire.read(id)
  if(confirmation===undefined)throw Error('dav-publish-unconfirmed')
  return verify(wire,id,confirmation)
}
export async function pullJournal(wire:JournalWire,cache:JournalCache,maxFetch=256,retry=new Set<string>()){
  if(!Number.isSafeInteger(maxFetch)||maxFetch<1||maxFetch>1024)throw Error('dav-size')
  const retained=await cache.load()
  const known=new Map(retained.map(x=>[x.id,x]))
  // The native listing authenticates the library marker, not only its name.
  const names=await wire.list()
  if(names.length>50_000||retained.length>100_000)throw Error('dav-size')
  const candidates=new Set<string>()
  for(const id of names)if(validEvent(id)&&!known.has(id))candidates.add(id)
  for(const row of retained)for(const parent of row.parents)if(!known.has(parent))candidates.add(parent)
  // Prefer unseen events over failed attempts. Rotate retries as well, so a
  // persistent backlog of damaged events cannot consume every batch.
  if(retry.size>50_000)throw Error('dav-size')
  const queue=new Set([...candidates].filter(id=>!retry.has(id)))
  for(const id of retry)if(!known.has(id))queue.add(id)
  const received:JournalChange[]=[], faults=new Set<string>()
  const attempted=new Set<string>()
  let more=false
  for(const id of queue){
    if(known.has(id))continue
    if(attempted.size>=maxFetch){more=true;break}
    attempted.add(id)
    try{
      const data=await wire.read(id)
      if(data===undefined){
        // A previously damaged orphan may have been removed. Still fault
        // current listing entries and any authenticated ancestry reference.
        if(candidates.has(id))faults.add(id)
        continue
      }
      const change=await verify(wire,id,data)
      known.set(id,change)
      received.push(change)
      for(const parent of change.parents)if(!known.has(parent)){candidates.add(parent);queue.add(parent)}
    }catch(error){
      if(!(error instanceof JournalEventFault))throw error
      faults.add(id)
    }
  }
  const merge=reduceJournal([...known.values()],true)
  const blockedChats=new Set(merge.pending.map(id=>known.get(id)!.chat))
  const missingParents=new Set<string>()
  for(const row of known.values())for(const id of row.parents)if(!known.has(id))missingParents.add(id)
  // Never infer ownership of a bad object from its unverified contents.
  const uncertain=more||[...faults].some(id=>!missingParents.has(id))
  if(received.length)await cache.add(received)
  for(const id of retry)if(known.has(id)||attempted.has(id))retry.delete(id)
  for(const id of faults)retry.add(id)
  return {...merge,received:received.length,more,blockedChats,uncertain,
    partial:uncertain||blockedChats.size>0||faults.size>0}
}
