const assert=require('node:assert/strict')
const {createHmac}=require('node:crypto')
const {pullJournal,prepareJournalChange,publishJournalChange,JournalEventFault}=require(process.argv[2])
const map=new Map(),makeCache=()=>{
 const persisted=new Map()
 return {load:async()=>[...persisted.values()], add:async rows=>{for(const r of rows)persisted.set(r.id,r)}}
}
let visible,loseAck=false,hides=new Set(),writes=0
const readErrors=new Map()
let listError,tagError
const wire={
 list:async()=>{if(listError)throw listError;return visible??[...map.keys()]},
 read:async s=>{if(readErrors.has(s))throw readErrors.get(s);return hides.has(s)?undefined:map.get(s)},
 write:async(s,bytes)=>{writes++;map.set(s,Uint8Array.from(bytes));if(loseAck)throw Error('disconnected')},
 tag:async bytes=>{if(tagError)throw tagError;return createHmac('sha256','fixture-library-key').update(bytes).digest('hex')},
}
const ref=n=>'obj-'+String(n).padStart(64,'0')
;(async()=>{
 const a=makeCache(),b=makeCache()
 const staged=await prepareJournalChange(wire,{chat:'demo',parents:[],ref:ref(1)})
 await assert.rejects(publishJournalChange(wire,staged,async()=>{throw Error('missing attachment')}))
 await assert.rejects(publishJournalChange(wire,staged,async()=>{},()=>false),/dav-busy/)
 assert.equal(writes,0)
 loseAck=true
 await publishJournalChange(wire,staged,async()=>{})
 await publishJournalChange(wire,staged,async()=>{throw Error('confirmed event should not upload again')})
 assert.equal(writes,1)
 const x=await prepareJournalChange(wire,{chat:'demo',parents:[staged.id],ref:ref(2)})
 const y=await prepareJournalChange(wire,{chat:'demo',parents:[staged.id],ref:ref(3)})
 await Promise.all([publishJournalChange(wire,x,async()=>{}),publishJournalChange(wire,y,async()=>{})])
 visible=[y.id];hides.add(staged.id)
 assert.deepEqual((await pullJournal(wire,a)).pending,[y.id])
 assert.equal((await pullJournal(wire,a)).views.size,0)
 hides.clear()
 const restored=await pullJournal(wire,a)
 assert.equal(restored.views.get('demo').main.ref,ref(3))
 assert.equal(restored.pending.length,0)
 visible=[x.id]
 const arrived=await pullJournal(wire,a)
 assert.equal(arrived.views.get('demo').conflicts.length,1)
 visible=[]
 assert.deepEqual((await pullJournal(wire,a)).views,arrived.views)
 visible=[staged.id,y.id,x.id]
 assert.deepEqual((await pullJournal(wire,b)).views,arrived.views)
 const tampered='evt-'+'f'.repeat(64)
 map.set(tampered,x.bytes)
 visible=[tampered]
 const spoofed=await pullJournal(wire,b)
 assert.equal(spoofed.partial,true);assert.equal(spoofed.uncertain,true)
 assert.equal((await b.load()).some(x=>x.id===tampered),false)
 const unrelated=await prepareJournalChange(wire,{chat:'healthy',parents:[],ref:ref(4)})
 const adverse=await prepareJournalChange(wire,{chat:'demo',parents:[staged.id],ref:'deleted'})
 map.set(unrelated.id,unrelated.bytes);map.set(adverse.id,adverse.bytes)
 const c=makeCache(), retry=new Set()
 // Faults fill the first bounded batch but do not monopolize the next.
 visible=[tampered,staged.id,unrelated.id,adverse.id]
 readErrors.set(staged.id,new JournalEventFault())
 const first=await pullJournal(wire,c,2,retry)
 assert.equal(first.partial,true);assert.equal(first.more,true)
 const second=await pullJournal(wire,c,2,retry)
 assert.equal(second.views.get('healthy').main.ref,ref(4))
 assert.deepEqual([...second.blockedChats],['demo'])
 assert(!second.views.has('demo'))
 assert.equal((await c.load()).some(row=>row.id===tampered||row.id===staged.id),false)
 const safelyPartial=await pullJournal(wire,makeCache())
 assert.equal(safelyPartial.uncertain,true)
 visible=[adverse.id,unrelated.id,staged.id]
 const attributable=await pullJournal(wire,makeCache())
 assert.equal(attributable.uncertain,false)
 assert.deepEqual([...attributable.blockedChats],['demo'])
 readErrors.delete(staged.id)
 const repaired=await pullJournal(wire,makeCache())
 assert.equal(repaired.partial,false)
 assert.equal(repaired.views.get('demo').main.ref,'deleted')
 // A vanished unreferenced orphan no longer suppresses writes, but an
 // inconsistent listing alone is not enough while corrupt bytes still exist.
 const orphanCache=makeCache(), orphanRetry=new Set()
 visible=[tampered]
 assert.equal((await pullJournal(wire,orphanCache,256,orphanRetry)).uncertain,true)
 visible=[]
 assert.equal((await pullJournal(wire,orphanCache,256,orphanRetry)).uncertain,true)
 map.delete(tampered)
 assert.equal((await pullJournal(wire,orphanCache,256,orphanRetry)).partial,false)
 assert.equal(orphanRetry.size,0)
 // Even a healthy event earlier in the list must not be persisted on a
 // library-wide failure (bad marker/key, authentication or bridge error).
 const closed=makeCache()
 listError=Error('dav-recovery-key')
 await assert.rejects(pullJournal(wire,closed),/dav-recovery-key/)
 listError=undefined
 visible=[unrelated.id,adverse.id]
 readErrors.set(adverse.id,Error('dav-auth'))
 await assert.rejects(pullJournal(wire,closed),/dav-auth/)
 readErrors.clear()
 tagError=Error('dav-not-configured')
 await assert.rejects(pullJournal(wire,closed),/dav-not-configured/)
 assert.deepEqual(await closed.load(),[])
 console.log('PASS: immutable transfer, lost ACK, durable cache, replay resistance, fault isolation, fair polling and fail-closed authentication')
})().catch(e=>{console.error(e);process.exitCode=1})
