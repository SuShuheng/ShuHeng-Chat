const assert=require('node:assert/strict')
const {createHmac}=require('node:crypto')
const {pullJournal,prepareJournalChange,publishJournalChange}=require(process.argv[2])
const map=new Map(),makeCache=()=>{
 const persisted=new Map()
 return {load:async()=>[...persisted.values()], add:async rows=>{for(const r of rows)persisted.set(r.id,r)}}
}
let visible,loseAck=false,hides=new Set(),writes=0
const wire={
 list:async()=>visible??[...map.keys()],
 read:async s=>hides.has(s)?undefined:map.get(s),
 write:async(s,bytes)=>{writes++;map.set(s,Uint8Array.from(bytes));if(loseAck)throw Error('disconnected')},
 tag:async bytes=>createHmac('sha256','fixture-library-key').update(bytes).digest('hex'),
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
 await assert.rejects(pullJournal(wire,b),/dav-format/)
 assert.equal((await b.load()).some(x=>x.id===tampered),false)
 console.log('PASS: immutable transfer, lost ACK, durable cache, missing ancestors, replay resistance')
})().catch(e=>{console.error(e);process.exitCode=1})
