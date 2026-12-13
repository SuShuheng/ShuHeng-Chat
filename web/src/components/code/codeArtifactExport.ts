import {isNative,sendNativeMessage} from '../../services/api/nativeBridge.js'

const byLanguage:Record<string,string>={
  html:'html',htm:'html',svg:'svg',xml:'xml',css:'css',scss:'scss',sass:'sass',less:'less',
  javascript:'js',js:'js',typescript:'ts',ts:'ts',jsx:'jsx',tsx:'tsx',
  json:'json',yaml:'yaml',yml:'yaml',toml:'toml',ini:'ini',markdown:'md',md:'md',
  python:'py',py:'py',ruby:'rb',rb:'rb',swift:'swift',java:'java',kotlin:'kt',kt:'kt',
  rust:'rs',rs:'rs',go:'go',golang:'go',c:'c',h:'h',cpp:'cpp','c++':'cpp',csharp:'cs','c#':'cs',
  bash:'sh',shell:'sh',sh:'sh',sql:'sql',csv:'csv',powershell:'ps1',ps1:'ps1',
  r:'r',php:'php',dart:'dart',lua:'lua',perl:'pl',pl:'pl',diff:'diff',mermaid:'mmd',
}
export const MAX_CODE_BYTES=1_048_576
export const codeBytes=(source:string)=>new TextEncoder().encode(source).length
export const MAX_CODE_PNG=12*1024*1024
const specialMime:Record<string,string>={
  html:'text/html',svg:'image/svg+xml',png:'image/png',css:'text/css',json:'application/json',xml:'application/xml',
}
export const codeFilename=(language:string)=>'code.'+(Object.hasOwn(byLanguage,language.trim().toLowerCase())?
  byLanguage[language.trim().toLowerCase()] : 'txt')

const shareshape = async (name:string,mime:string,text:string|Blob) => {
  const file=new File([text],name,{type:mime})
  if(navigator.canShare?.({files:[file]})){ await navigator.share({files:[file]});return true }
  const url=URL.createObjectURL(file)
  const anchor=document.createElement('a')
  anchor.href=url;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove()
  setTimeout(()=>URL.revokeObjectURL(url),20_000)
  return true
}
export async function shareCode(source:string,language:string,renderedSVG=false):Promise<boolean>{
  const name=renderedSVG?'preview.svg':codeFilename(language)
  const ext=name.split('.').at(-1)!
  const mime=specialMime[ext]??'text/plain'
  if(!source || codeBytes(source)>MAX_CODE_BYTES)return false
  try{
    return isNative ? await sendNativeMessage({op:'codeArtifactShare',name,mime,text:source})===true
      : await shareshape(name,mime,source)
  }catch(error){return error instanceof DOMException && error.name==='AbortError'}
}

const toBase64=(blob:Blob)=>new Promise<string>((resolve,reject)=>{
  const reader=new FileReader()
  reader.onerror=()=>reject(reader.error)
  reader.onload=()=>resolve(String(reader.result))
  reader.readAsDataURL(blob)
})
export async function exportCodePNG(png:Blob,copy:boolean):Promise<boolean>{
  if(!png.size || png.size>MAX_CODE_PNG || png.type!=='image/png')return false
  try{
    if(isNative){
      const encoded=await toBase64(png)
      return (await sendNativeMessage(copy ? {op:'codeArtifactCopyImage',png:encoded} :
        {op:'codeArtifactShare',name:'preview.png',mime:'image/png',png:encoded}))===true
    }
    if(copy){
      if(!navigator.clipboard?.write || typeof ClipboardItem==='undefined')return false
      await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
      return true
    }
    return await shareshape('preview.png','image/png',png)
  }catch(error){return error instanceof DOMException && error.name==='AbortError'}
}

// Use the existing image bridge, preserving original bytes for Photos,
// MediaStore, and the system share sheet (never re-encode through PNG).
export async function exportGIF(blob:Blob,save:boolean,signal:AbortSignal){
  if(!blob.size||blob.size>8*1024*1024||blob.type!=='image/gif'){throw Error('too-large')}
  if(isNative){
    const dataUrl=await toBase64(blob)
    if(signal.aborted||document.hidden){return false}
    const result=await sendNativeMessage({op:save?'saveGeneratedImage':'exportGeneratedImage',dataUrl})
    if(result==='cancelled'){return false}
    if(result!==true){throw Error('export')}
    return true
  }
  if(!save&&navigator.userActivation?.isActive){return shareshape('preview.gif','image/gif',blob)}
  const url=URL.createObjectURL(blob)
  const anchor=document.createElement('a')
  anchor.download='preview.gif';anchor.href=url;document.body.append(anchor);anchor.click();anchor.remove()
  setTimeout(()=>URL.revokeObjectURL(url),20_000)
  return true
}
