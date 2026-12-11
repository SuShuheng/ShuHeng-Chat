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
async function verify(wire:JournalWire,id:string,data:Uint8Array){
  if(data.length>eventLimit||await named(wire,data)!==id)throw Error('dav-format')
  return setFromBody(id,data)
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
export async function pullJournal(wire:JournalWire,cache:JournalCache,maxFetch=256){
  if(!Number.isSafeInteger(maxFetch)||maxFetch<1||maxFetch>1024)throw Error('dav-size')
  const retained=await cache.load()
  const known=new Map(retained.map(x=>[x.id,x]))
  const names=await wire.list()
  if(names.length>50_000||retained.length>100_000)throw Error('dav-size')
  const queue=new Set<string>()
  for(const row of retained)for(const parent of row.parents)if(!known.has(parent))queue.add(parent)
  for(const id of names)if(validEvent(id)&&!known.has(id))queue.add(id)
  const received:JournalChange[]=[]
  let fetched=0
  for(const id of queue){
    if(known.has(id))continue
    if(fetched++>=maxFetch)break
    const data=await wire.read(id)
    if(data===undefined)continue
    const change=await verify(wire,id,data)
    known.set(id,change)
    received.push(change)
    for(const parent of change.parents)if(!known.has(parent))queue.add(parent)
  }
  const merge=reduceJournal([...known.values()])
  if(received.length)await cache.add(received)
  return {...merge,received:received.length,more:fetched>maxFetch}
}
