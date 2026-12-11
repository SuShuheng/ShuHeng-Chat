import { sendNativeMessage } from './nativeBridge.js'

export type AttachmentSource = 'camera' | 'photos' | 'files'
const CHUNK = 192 * 1024
const ID = /^[a-zA-Z0-9_-]{1,100}$/
export type PickedFile = {id:string;name:string;type:string;size:number}
const TIMEOUT = 'attachment-picker-failed'

const bounded = <T>(work: Promise<T>, signal: AbortSignal, ms: number): Promise<T> => {
  let cleanup = () => {}
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    const timer = setTimeout(() => reject(new Error(TIMEOUT)), ms)
    signal.addEventListener('abort', abort, {once:true})
    cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort',abort) }
    if (signal.aborted) abort()
    work.then(resolve,reject)
  }).finally(cleanup)
}

export const pickNativeAttachments = async (
  source:AttachmentSource, accept:string, signal:AbortSignal,
  preflight:(files:ReadonlyArray<PickedFile>)=>void,
):Promise<File[]> => {
  signal.throwIfAborted()
  const requestId = crypto.randomUUID()
  const ids = new Set<string>()
  let complete = false
  const release = async (id:string) => {
    if (await bounded(sendNativeMessage({op:'releaseAttachment',id}),signal,12_000) === true) ids.delete(id)
  }
  try {
    const picked = await bounded(sendNativeMessage({op:'pickAttachment',source,accept,requestId}),
      signal, 10*60_000) as {files?:unknown} | null
    if (!Array.isArray(picked?.files)) throw new Error(TIMEOUT)
    for (const row of picked.files) {
      if (row && typeof row.id==='string' && ID.test(row.id)) ids.add(row.id)
    }
    if (picked.files.length>10) throw new Error('attachment-too-large')
    if (ids.size!==picked.files.length) throw new Error(TIMEOUT)
    const entries = picked.files as PickedFile[]
    for (const entry of entries) {
      if(typeof entry.name!=='string'||!entry.name.trim()||entry.name.length>512||
        /[\u0000-\u001f/\\]/.test(entry.name)||typeof entry.type!=='string'||entry.type.length>150||
        !Number.isSafeInteger(entry.size)||entry.size<=0) throw new Error(TIMEOUT)
    }
    preflight(entries)
    const files:File[]=[]
    for(const entry of entries) {
      let parts:Uint8Array<ArrayBuffer>[]=[]
      const blobs:Blob[] = []
      for(let offset=0;offset<entry.size;offset+=CHUNK){
        signal.throwIfAborted()
        const length=Math.min(CHUNK,entry.size-offset)
        const reply=await bounded(sendNativeMessage({op:'readAttachmentChunk',id:entry.id,offset,length}),signal,12_000) as {data?:unknown} | null
        if(typeof reply?.data!=='string'||reply.data.length!==Math.ceil(length/3)*4) throw new Error(TIMEOUT)
        const decoded=atob(reply.data)
        if(decoded.length!==length) throw new Error(TIMEOUT)
        const bytes=new Uint8Array(length)
        for(let i=0;i<length;i++)bytes[i]=decoded.charCodeAt(i)
        parts.push(bytes)
        // Let the browser's blob store own copied bytes. Do not retain a
        // second, file-sized set of JavaScript arrays during File creation.
        if (parts.length===8 || offset+length===entry.size) {
          blobs.push(new Blob(parts))
          parts=[]
        }
      }
      files.push(new File(blobs,entry.name,{type:entry.type}))
      await release(entry.id)
    }
    signal.throwIfAborted()
    complete = ids.size===0
    return files
  }finally{
    if (!complete) {
      // Do not let a dead bridge block the original picker error.
      // Release individual IDs for old bridges, and cancel by owner for new ones.
      for (const id of ids) void sendNativeMessage({op:'releaseAttachment',id}).catch(()=>{})
      void sendNativeMessage({op:'cancelAttachment',requestId}).catch(()=>{})
    }
  }
}
