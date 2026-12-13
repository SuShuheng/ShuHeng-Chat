const assert=require('node:assert/strict')
const {reduceJournal}=require(process.argv[2])
const id=n=>'evt-'+String(n).padStart(64,'0')
const ref=n=>'obj-'+String(n).padStart(64,'0')
const initial={id:id(1),chat:'chat1',parents:[],ref:ref(1)}
const iphone={id:id(2),chat:'chat1',parents:[initial.id],ref:ref(2)}
const ipad={id:id(3),chat:'chat1',parents:[initial.id],ref:ref(3)}
const resolved={id:id(4),chat:'chat1',parents:[iphone.id,ipad.id],ref:ref(4)}
const remove={id:id(5),chat:'chat1',parents:[initial.id],ref:'deleted'}
const view=(...rows)=>reduceJournal(rows).views.get('chat1')
const concurrent=view(initial,iphone,ipad)
assert.equal(concurrent.main.ref,iphone.ref)
assert.equal(concurrent.conflicts[0].ref,ipad.ref)
assert.equal(concurrent.conflicts[0].forkId,'sync-fork-'+ipad.id.slice(4))
assert.deepEqual(view(ipad,iphone,iphone,initial),concurrent)
assert.deepEqual(reduceJournal([resolved,iphone,initial]).pending,[resolved.id])
assert.deepEqual(view(resolved,iphone,ipad,initial).conflicts,[])
assert.equal(view(resolved,iphone,ipad,initial).main.ref,resolved.ref)
assert.equal(view(remove,iphone,initial).main.ref,'deleted')
assert.equal(view(iphone,remove,initial).conflicts[0].ref,iphone.ref)
assert.equal(view(initial,iphone,{...ipad,ref:iphone.ref}).conflicts.length,0)
assert.throws(()=>view(initial,iphone,{...iphone,ref:ipad.ref}),/dav-format/)
assert.throws(()=>reduceJournal([initial,{...iphone,chat:'wrongchat'}]),/dav-format/)
const isolated=reduceJournal([initial,{...iphone,chat:'wrongchat'}],true)
assert.deepEqual(isolated.pending,[iphone.id])
assert.equal(isolated.views.get('chat1').main.id,initial.id)
assert.throws(()=>view({...initial,parents:[initial.id]}),/dav-format/)
console.log('PASS: deterministic multi-device merge, stale listings, duplicate delivery, conflict and deletion recovery')
