// Pure format-v2 reducer.
// Incoming rows must first be authenticated and matched to their object names.
export type JournalChange={id:string; chat:string; parents:string[]; ref:string}
export type JournalHead={id:string; ref:string; depth:number}
export type JournalView={main:JournalHead; conflicts:Array<JournalHead&{forkId:string}>}
const eventId=(id:unknown):id is string=>typeof id==='string'&&/^evt-[0-9a-f]{64}$/.test(id)
const chatId=(id:unknown):id is string=>typeof id==='string'&&/^[a-z0-9_-]{1,128}$/i.test(id)&&
  !['__proto__','prototype','constructor'].includes(id)
const recordRef=(ref:unknown):ref is string=>ref==='deleted'||typeof ref==='string'&&/^obj-[0-9a-f]{64}$/.test(ref)
const maxParents=64
const maxEvents=100_000

export function reduceJournal(changes:ReadonlyArray<JournalChange>,isolateAncestry=false){
  if(changes.length>maxEvents)throw Error('dav-size')
  const rows=new Map<string,JournalChange>()
  for(const change of changes){
    if(!change||!eventId(change.id)||!chatId(change.chat)||!recordRef(change.ref)||
       !Array.isArray(change.parents)||change.parents.length>maxParents||
       !change.parents.every(eventId)||new Set(change.parents).size!==change.parents.length||
       change.parents.includes(change.id))throw Error('dav-format')
    const parents=[...change.parents].sort()
    const prior=rows.get(change.id)
    if(prior&&(prior.chat!==change.chat||prior.ref!==change.ref||prior.parents.join()!==parents.join()))
      throw Error('dav-format')
    rows.set(change.id,{id:change.id,chat:change.chat,ref:change.ref,parents})
  }

  // A temporary stale or paginated listing must not turn an unresolved
  // child into a new root. Only records with their full ancestry are applied.
  const waiting=new Map<string,number>()
  const children=new Map<string,string[]>()
  const topological:string[]=[]
  for(const change of rows.values()){
    waiting.set(change.id,change.parents.length)
    if(!change.parents.length)topological.push(change.id)
    for(const parent of change.parents){
      const source=rows.get(parent)
      if(!source)continue
      if(source.chat!==change.chat){
        if(!isolateAncestry)throw Error('dav-format')
        continue // never satisfy this invalid ancestry edge
      }
      const list=children.get(parent)??[]
      list.push(change.id);children.set(parent,list)
    }
  }

  const depths=new Map<string,number>()
  const superseded=new Set<string>()
  const heads=new Map<string,JournalHead[]>()
  for(let i=0;i<topological.length;i++){
    const id=topological[i]
    const row=rows.get(id)!
    depths.set(id,1+Math.max(0,...row.parents.map(p=>depths.get(p)!)))
    for(const p of row.parents)superseded.add(p)
    for(const child of children.get(id)??[]){
      const remaining=waiting.get(child)!-1
      waiting.set(child,remaining)
      if(!remaining)topological.push(child)
    }
  }
  const pending=[...rows.keys()].filter(id=>!depths.has(id)).sort()
  for(const [id,depth] of depths){
    if(superseded.has(id))continue
    const {chat,ref}=rows.get(id)!
    const list=heads.get(chat)??[]
    list.push({id,depth,ref});heads.set(chat,list)
  }

  const views=new Map<string,JournalView>()
  for(const [chat,revisions] of heads){
    revisions.sort((a,b)=>Number(b.ref==='deleted')-Number(a.ref==='deleted')||
      (b.depth-a.depth)||(a.id<b.id?-1:a.id>b.id?1:0))
    const main=revisions[0]
    const seen=new Set([main.ref])
    const conflicts:JournalView['conflicts']=[]
    for(const row of revisions.slice(1)){
      if(row.ref==='deleted'||seen.has(row.ref))continue
      seen.add(row.ref)
      conflicts.push({...row,forkId:'sync-fork-'+row.id.slice(4)})
    }
    views.set(chat,{main,conflicts})
  }
  return {views,pending}
}
