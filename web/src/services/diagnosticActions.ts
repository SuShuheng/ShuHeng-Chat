import { isNative, sendNativeMessage } from './api/nativeBridge.js'

type Action = 'chatNew'|'chatOpen'|'chatBranch'|'chatRename'|'chatDelete'|'chatPin'|'chatEdit'|'chatRetry'|'chatContinue'|'chatResume'
  |'historyImport'|'historyExport'|'historyClear'|'searchSettings'|'imageSettings'|'documentSettings'|'modelSettings'
  |'settingsOpen'|'codeRenderSettings'|'attachmentAdd'|'attachmentRemove'|'attachmentRetry'
type Phase = 'started'|'completed'|'failed'|'cancelled'
// Never include user-provided strings, exception text, IDs, filenames or payloads.
export const diagnosticFeature = (feature:Action,phase:Phase='completed') => {
  if (isNative) void sendNativeMessage({op:'diagnosticFeature',feature,phase}).catch(()=>{})
}
export const trackDiagnostic = async <T,>(action:Action, run:()=>Promise<T>):Promise<T> => {
  diagnosticFeature(action,'started')
  try {
    const value=await run()
    diagnosticFeature(action,value===false||value===null?'failed':'completed')
    return value
  } catch (error) {
    diagnosticFeature(action,error instanceof DOMException && error.name==='AbortError'?'cancelled':'failed')
    throw error
  }
}
