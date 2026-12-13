import { isAndroid, isNative, sendNativeMessage } from '../api/nativeBridge.js'
import { exportHistory } from './backup.js'

let saving = false
const chunkBytes = 256 * 1024

/** iOS handles the trusted main-frame blob as a WKDownload; Android streams
 *  bounded chunks to a private staging file before opening Save As. */
export async function saveHistoryZip(ids?: readonly string[]): Promise<boolean> {
  if (saving) return false
  saving = true
  let handle: string | undefined
  try {
    const {name, blob} = await exportHistory(ids)
    if (isNative && isAndroid) {
      const result = await sendNativeMessage({op:'historyZipStage',name,size:blob.size})
      if(typeof result!=='string' || !result)throw new Error('Could not stage ZIP')
      handle = result
      for(let offset=0;offset<blob.size;offset+=chunkBytes){
        const bytes=new Uint8Array(await blob.slice(offset,offset+chunkBytes).arrayBuffer())
        let binary=''
        for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
        if(await sendNativeMessage({op:'historyZipAppend',handle,offset,data:btoa(binary)})!==true)
          throw new Error('Could not write ZIP')
      }
      const saved=await sendNativeMessage({op:'historyZipSave',handle})
      if(saved==='cancelled')return false
      if(saved!==true)throw new Error('Could not save ZIP')
      return true
    }
    const url=URL.createObjectURL(blob)
    try {
      const link=document.createElement('a')
      link.href=url
      link.download=name
      document.body.append(link)
      try { link.click() } finally { link.remove() }
    } finally {
      setTimeout(()=>URL.revokeObjectURL(url),60_000)
    }
    return true
  } finally {
    if(handle) void sendNativeMessage({op:'historyZipCancel',handle}).catch(()=>{})
    saving = false
  }
}
