import {sendNativeMessage} from '../api/nativeBridge.js'
import pinnedCatalog from './preview-cdn-catalog.json' with {type:'json'}

/** Only stable public resource providers. Never enable arbitrary hosts,
 * intranet URLs, socket protocols or credentials from generated HTML. */
export const previewCDNs = ['cdn.jsdelivr.net','unpkg.com','cdnjs.cloudflare.com','fonts.googleapis.com','fonts.gstatic.com'] as const
const bundled=new Set([
  'https://cdn.jsdelivr.net/npm/three@0.158.0/build/three.min.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
  'https://unpkg.com/three@0.160.0/build/three.module.js',
])
const routes = new Map<string,{id:string;sources:string[]}>()
for(const [id,{origins,mirrors}] of Object.entries(pinnedCatalog)){
  for(const url of [...origins,...mirrors]) routes.set(url,{
    id,sources:[...new Set([url,...mirrors,...(mirrors.includes(url)?origins.slice(0,1):[])])],
  })
}
const classicScript=/<script\s+src\s*=\s*(["'])(https:\/\/[^\s"'<>]+)\1\s*>\s*<\/script\s*>/g
const matchingClassic=(html:string)=>[...html.matchAll(classicScript)].flatMap(match=>{
  const route=routes.get(match[2]!)
  return route? [{...route,tag:match[0],at:match.index!}]:[]
})
export const needsPreviewCDNMirror=(html:string)=>matchingClassic(html).length>0

/** Only the trusted consent UI calls this. Native independently checks the
 * same table and verifies SHA-256. Approving a route cannot give the web
 * page open access to the mirror. Preserve the original tag order. */
export async function prepareAuthorizedHTML(html:string, stillAuthorized:()=>boolean):Promise<string>{
  const active=new Map<string,Promise<string>>()
  const matched=matchingClassic(html)
  if(matched.length>16)throw new Error('preview-cdn-limit')
  const replacements=await Promise.all(matched.map(async ({id,tag,at,sources})=>{
    const key=id+'\n'+sources[0]
    let load=active.get(key)
    if(!load){
      load=(async()=>{
        for(const source of sources){
          if(!stillAuthorized())throw new Error('preview-cdn-cancelled')
          const text=await sendNativeMessage({op:'codePreviewPinnedLibrary',id,source}).catch(()=>false)
          if(typeof text==='string'&&text&&!/<\/script/i.test(text))return text
        }
        throw new Error('preview-cdn-unavailable')
      })()
      active.set(key,load)
    }
    return {at,tag,text:await load}
  }))
  let cursor=0,rendered=''
  for(const {at,tag,text} of replacements){
    rendered+=html.slice(cursor,at)+'<script>'+text+'</script>'
    cursor=at+tag.length
    if(rendered.length>2_500_000)throw new Error('preview-cdn-limit')
  }
  return rendered+html.slice(cursor)
}

export function previewNetworkHosts(code:string):string[]{
  const hosts=new Set<string>()
  for(const [raw] of code.matchAll(/\bhttps:\/\/[^\s"'<>\\`]+/giu)){
    try{
      const url=new URL(raw.replace(/[),;]+$/u,''))
      if(url.protocol!=='https:'||url.username||url.password||url.port||bundled.has(url.href))continue
      if(previewCDNs.some(host=>host===url.hostname))hosts.add(url.hostname)
    }catch{/* ignore invalid URL text */}
  }
  for(const {sources} of matchingClassic(code))for(const url of sources)hosts.add(new URL(url).hostname)
  return [...hosts].sort()
}

const key='chat-demo:html-network-v1:'
export const previewFingerprint=async (code:string):Promise<string|null>=>{
  if(crypto.subtle){
    try{
      const buffer=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))
      return Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('')
    }catch{/* use the trusted native bridge in non-secure contexts */}
  }
  try{
    const value=await sendNativeMessage({op:'codePreviewDigest',html:code})
    return typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)?value:null
  }catch{return null}
}

export function previewGrant(id:string,hosts:readonly string[]):boolean{
  try{return localStorage.getItem(key+id)===hosts.join(',')}catch{return false}
}

export function setPreviewGrant(id:string,hosts?:readonly string[]):boolean{
  try{
    if(hosts) localStorage.setItem(key+id,hosts.join(','))
    else localStorage.removeItem(key+id)
    return true
  }catch{return false}
}
