import {canonicalAgentTool} from '../api/appToolLimits.js'
import type {ToolEvidence,Proof} from './agentPlan.js'
import type {ToolExchange} from '../api/types.js'
import type {CapturedTool} from './imageSelection.js'

// A transient, turn-local journal; never serialize provider IDs or browser data
// into history. Throttle repeated failures/stalls, not productive turn length.
function viewDigest(value:unknown){
  if(typeof value!=='string')return undefined
  let hash=2166136261
  for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619)
  return hash
}
export function createAgentJournal(){
  let current:CapturedTool|undefined, args:Record<string,unknown>={}, wireArgs:Record<string,unknown>={}
  let batch:ToolExchange[]=[], progress=false, stagnant=0, unproductive=0
  const evidence:ToolEvidence=new Map()
  const created=new Map<string,{slot:string;kind:'html'|'svg'}>()
  const seen=new Set<string>(),ids=new Set<string>()
  const receipts:ToolExchange[]=[]
  const blockedIDs=new Set<string>()
  // Unlike the rolling receipts, known failures on this turn's deliverables
  // stay actionable until the replacement has passed a full compatibility check.
  const repairs=new Map<string,Record<string,unknown>>()
  let prematureFinishes=0
  const retryRenderFinish=()=>++prematureFinishes<=2
  const verdicts=new Map<string,Record<string,unknown>>()
  const renderEpoch=new Map<string,number>()
  // Ephemeral, per-turn observations. Never put page data in plan history,
  // logs, sync, system instructions, or future turns. Keep only opaque
  // receipt handles and the model's short conclusions, not DOM snapshots.
  type Note={item:number;outcome:string;note:string}
  const browserRows:{page:string;action:string}[]=[],notes:Note[]=[]
  let sensitive=false,revoked=false
  const redact=(r:ToolExchange):ToolExchange=>canonicalAgentTool(r.name)==='shuheng_browser'&&r.result.ok?
    {...r,result:{ok:false,error:'browser_access_changed'}}:r
  function revokeBrowser(){
    if(!sensitive)return
    revoked=true
    evidence.delete('shuheng_browser')
    browserRows.length=0
    notes.length=0
    batch=batch.map(redact)
  }
  function clear(){
    revokeBrowser()
    batch=[]
    receipts.length=0
    notes.length=0
    begin()
  }
  // A transplanted or freshly generated ref is not evidence the previous
  // interaction failed. Keep the page readable but block mutations this turn.
  const unknownPages=new Set<string>()
  const mutationPage=()=>current?.name==='shuheng_browser'&&typeof args.page==='string'&&
    (args.action==='click'||args.action==='input')?args.page:undefined
  const replayBlocked=()=>unknownPages.has(mutationPage()??'')

  const begin=(call?:CapturedTool,input?:unknown,raw?:unknown)=>{
    current=call
    args=input&&typeof input==='object'&&!Array.isArray(input)?input as Record<string,unknown>:{}
    wireArgs=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:args
  }
  function record(result:Record<string,unknown>){
    if(!current)return
    const page=mutationPage()
    if(page&&typeof result.error==='string'&&result.error.endsWith('do_not_replay'))unknownPages.add(page)
    const {id,name,wireName:currentWireName}=current
    current=undefined
    if(name==='shuheng_browser'&&result.ok===true){
      sensitive=true
      revoked=false
      if(typeof result.page==='string'&&/^(render_[a-f0-9]{32}|reader-[a-f0-9]{64}|copy-[a-f0-9]{24})$/.test(result.page)&&
        typeof args.action==='string'&&/^(open|read|scroll|click|input|errors)$/.test(args.action)){
        browserRows.push({page:result.page,action:args.action})
        if(browserRows.length>8)browserRows.shift()
      }
    }
    if(name==='shuheng_update_todo'&&result.ok===true&&!revoked&&typeof args.note==='string'&&
      typeof args.item==='number'&&typeof args.outcome==='string'&&notes.length<24)
      notes.push({item:args.item,outcome:args.outcome,note:args.note.slice(0,120)})
    const targetID=typeof result.id==='string'?result.id:typeof args.id==='string'?args.id:''
    const isWrite=name==='shuheng_write_render'||name==='shuheng_create_render'
    const committedWrite=(isWrite||name==='shuheng_update_render')&&
      result.ok===true&&!result.reused&&!result.unchanged&&Boolean(targetID)
    if(committedWrite){
      renderEpoch.set(targetID,1+(renderEpoch.get(targetID)??0))
      verdicts.delete(targetID)
      blockedIDs.delete(targetID)
    }
    const rejectedEdit=name==='shuheng_update_render'||isWrite&&typeof args.id==='string'
    if(name==='shuheng_check_render'||rejectedEdit||result.ok===true)noteRenderVerdict(result,rejectedEdit,committedWrite)
    const signature=name==='shuheng_read_render'?JSON.stringify([name,targetID,renderEpoch.get(targetID),
      result.line,result.column,typeof result.source==='string'?result.source.length:0]):
      name==='shuheng_check_render'&&targetID?JSON.stringify([name,targetID,renderEpoch.get(targetID),result.verdict,result.error]):
      JSON.stringify([name,args.id,args.item,args.version,args.query,args.mode,args.offset,args.action,
      args.page,name==='shuheng_browser'?viewDigest(result.visible):args.ref,args.direction,result.page,result.id,result.version,result.nextOffset,result.line,result.column])
    const ok=result.ok===true&&!result.reused&&!result.unchanged
    const repeatedRead=name==='shuheng_read_render'&&seen.has(signature)
    if(ok){
      const action=typeof args.action==='string'?args.action:undefined
      const target=typeof result.id==='string'?result.id:typeof result.page==='string'?result.page:undefined
      if(isWrite&&target&&typeof result.slot==='string'&&
        (result.kind==='html'||result.kind==='svg'))created.set(target,{slot:result.slot,kind:result.kind})
      const binding=target?created.get(target):undefined
      const proof:Proof&{slot?:string}={action,target,...binding}
      if(result.kind==='html'||result.kind==='svg')proof.kind=result.kind
      // A detached fragment, partial check or diagnostic-only response cannot
      // certify a live card. Revoke stale proof on edits and new failures.
      if((isWrite||name==='shuheng_update_render')&&target&&
        evidence.get('shuheng_check_render')?.target===target)evidence.delete('shuheng_check_render')
      const check=result.check as {syntax?:{status?:unknown};launch?:{status?:unknown}}|undefined
      const cdn=result.cdn as {status?:unknown}|undefined
      if(name==='shuheng_check_render'&&(!target||result.fragment||check?.syntax?.status!=='passed'||
        check.launch?.status!=='passed'||(cdn?.status!=='supported'&&cdn?.status!=='none_detected')))evidence.delete(name)
      else evidence.set(name,proof)
      if((!seen.has(signature)||name==='shuheng_update_render')&&result.verdict!=='blocked'&&!(name==='shuheng_check_render'&&result.fragment)){
        progress=true
        seen.add(signature)
      }
    }else {
      evidence.delete(name)
      if(name==='shuheng_check_render'&&targetID&&result.verdict==='blocked'&&!seen.has(signature)){
        progress=true
        seen.add(signature)
      }
    }
    if(ok&&name==='shuheng_read_render'&&typeof result.source==='string'&&repeatedRead){
      const {source,...meta}=result
      result={...meta,repeated:true,hint:'This same range was already read. Search for the failing code; edit the same card or advance the cursor.'}
    }
    if(id&&/^[\w:.-]{1,256}$/.test(id)&&/^[a-zA-Z0-9_-]{1,64}$/.test(name)&&!ids.has(id)){
      ids.add(id)
      const safeInput=Object.fromEntries(Object.entries(wireArgs).filter(([key,val])=>
        ['slot','kind','action','id','mode','version','item','outcome','offset','limit','cursor','file_path','path','startLine','endLine'].includes(key)&&
        (typeof val==='string'&&val.length<=100||typeof val==='number')))
      batch.push({id,name:currentWireName??name,input:safeInput,result})
    }
  }
  function noteRenderVerdict(result:Record<string,unknown>,rejectedEdit=false,committedWrite=false){
    const {id,verdict,cdn,check}=result as {id?:unknown;verdict?:unknown;cdn?:{status?:unknown;resources?:{status?:unknown;line?:unknown}[]};check?:{syntax?:{status?:unknown;diagnostics?:{line?:unknown}[]};launch?:{status?:unknown;diagnostics?:{line?:unknown}[]}}}
    if(typeof id!=='string'||result.fragment||!['passed','blocked','unverified'].includes(String(verdict)))return
    const detail={id,verdict,error:result.error,cdn:cdn?.status,syntax:check?.syntax?.status,launch:check?.launch?.status,
      blockedLines:cdn?.resources?.filter(row=>row.status==='unsupported').slice(0,4).map(row=>row.line),
      codeLines:[...(check?.syntax?.diagnostics??[]),...(check?.launch?.diagnostics??[])].slice(0,4).map(row=>row.line)}
    // A detached historical audit is not permission to edit the old card. A
    // failing write/edit, or a check on this turn's draft, is a delivery blocker.
    if(verdict==='blocked'&&(result.draft===true||renderEpoch.has(id)||rejectedEdit||repairs.has(id)))repairs.set(id,{...detail,rejectedEdit:rejectedEdit||repairs.get(id)?.rejectedEdit===true})
    // A rejected edit did not modify the saved source. A subsequent Check of
    // that same ID tests the previous source and cannot validate the edit.
    if(result.ok===true&&verdict!=='blocked'&&check&&cdn&&
      (committedWrite||repairs.get(id)?.rejectedEdit!==true))repairs.delete(id)
    if(verdict==='unverified'&&blockedIDs.has(id))return
    if(verdict==='blocked'&&!rejectedEdit)blockedIDs.add(id)
    else if(verdict==='passed')blockedIDs.delete(id)
    verdicts.set(id,detail)
    if(verdicts.size>12)verdicts.delete(verdicts.keys().next().value!)
  }
  function take(browserAllowed=true){
    if(!browserAllowed)revokeBrowser()
    const rows=batch
    batch=[]
    ids.clear()
    // Retain compact factual observations (not raw page content) for continuity.
    for(const r of rows){
      if(canonicalAgentTool(r.name)==='shuheng_browser')continue
      const {id,kind,slot,version,current,phase,ok,error}=r.result
      receipts.push({...r,result:{id,kind,slot,version,current,phase,ok,error}})
    }
    if(receipts.length>12)receipts.splice(0,receipts.length-12)
    // Attach only as untrusted data to a real paired tool result; never
    // create an assistant request/tool ID just for memory.
    if(rows.length&&(notes.length||browserRows.length)){
      const last=rows.pop()!
      rows.push({...last,result:{...last.result,turnData:{untrusted:true,steps:notes.slice(),pages:browserRows.slice()}}})
    }
    return rows
  }
  function endBatch(){
    begin()
    stagnant=progress?0:stagnant+1
    // Changing a query or scrolling forever is not a completed task. Reset
    // this watchdog only on an actual output, edit or validated transition.
    unproductive=batch.some(r=>r.result.ok&&!r.result.reused&&!r.result.unchanged&&
      (/_(?:submit_plan|update_todo|image|update_render|write_render|create_render)$/.test(canonicalAgentTool(r.name))))?0:unproductive+1
    progress=false
    return stagnant>=3||unproductive>=48
  }
  return {begin,record,take,endBatch,evidence,replayBlocked,clear,revokeBrowser,sensitive:()=>sensitive,blockedRender:(id:string)=>blockedIDs.has(id),
    noteRenderVerdict,renderRepairPending:(id:string)=>repairs.has(id),
    rejectedRenderEdit:(id:string)=>repairs.get(id)?.rejectedEdit===true,renderRepairs:()=>[...repairs.values()],retryRenderFinish,receipts:()=>[...receipts.slice(-8).map(({name,result})=>({tool:name,result})),
      ...[...verdicts.values()].map(result=>({tool:'shuheng_check_render',result}))]}
}

/** Reject only a standalone provider control frame accidentally sent as prose. */
export function isLeakedToolFrame(text:string):boolean {
  const value=text.trim()
  if(!value||value.length>220000)return false
  return /^<[｜|]DSML[｜|]\s*calls\s*>\s*<[｜|]DSML[｜|]\s*invoke\b[\s\S]*<\/[｜|]DSML[｜|]\s*calls\s*>$/u.test(value)
}
