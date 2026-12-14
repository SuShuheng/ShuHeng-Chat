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

/** Offline membership only. Use the actual preview allowlist and exact
 * classic-script substitutions, never network or permission state. */
const localClassicURL='https://cdn.jsdelivr.net/npm/three@0.158.0/build/three.min.js'
const localClassicTag=/<script\s+src\s*=\s*(["'])https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.158\.0\/build\/three\.min\.js\1\s*>\s*<\/script\s*>/
export function checkPreviewCDNs(kind:'html'|'svg',input:string) {
  const source=input.replace(/<!--[\s\S]*?-->|[\t ]xmlns(?::[\w.-]+)?\s*=\s*(["'])[^"']*\1/giu,
    part=>part.replace(/[^\r\n]/g,' '))
  const local=kind==='html'?localClassicTag.exec(source):null
  const pinned=kind==='html'?matchingClassic(source):[]
  const overMirrorLimit=pinned.length>16
  const rows:Array<{line:number;host:string;status:'bundled'|'supported'|'mirror'|'unsupported'|'unresolved';mirrors?:string[]}>=[]
  const seen=new Set<string>()
  const position=(i:number)=>1+(source.slice(0,i).match(/\n/g)?.length??0)
  let unresolvedAt:number|undefined
  const unresolved=(at:number)=>{ unresolvedAt??=position(at) }
  let truncated=false
  const rawURLs=/\bhttps?:\/\/[^\s"'<>\\\x60]+|(?:\b(?:src|href|srcset|poster|data)\s*=\s*|url\(\s*|@import\s+)(?:["']?)(\/\/[^\s"'<>\\\x60]+)/giu
  for(const match of source.matchAll(rawURLs)){
    const raw=(match[1]??match[0]).replace(/[),;]+$/u,'')
    const at=match.index+match[0].lastIndexOf(match[1]??match[0])
    if(at&&/[:\w/]/u.test(source[at-1]!))continue
    try{
      const url=new URL(raw.startsWith('//')?'https:'+raw:raw)
      const host=url.hostname
      if(!host||host.length>253)continue
      const allowed=kind==='html'&&!raw.startsWith('//')&&url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
        !/^https:\/\/[^/?#]+:\d+(?:[/?#]|$)/iu.test(raw)
      const slot=allowed?pinned.find(m=>at>=m.at&&at<m.at+m.tag.length):undefined
      const alternatives=slot&&!overMirrorLimit?[...new Set(slot.sources.filter(u=>u!==raw).map(u=>new URL(u).hostname))]:[]
      // Native inlines only the first exact synchronous r158 tag, and
      // injects r160 through its static module import map, not a script src.
      const localClassic=raw===localClassicURL&&local&&at>=local.index&&at<local.index+local[0].length
      const localModule=bundled.has(raw)&&raw!==localClassicURL&&
        /\b(?:from|import)\s*["']$/u.test(source.slice(Math.max(0,at-48),at))
      const canonicalURL=url.href
      const status=!allowed?'unsupported':localClassic||localModule?'bundled':
        bundled.has(canonicalURL)?'unsupported':slot&&overMirrorLimit?'unresolved':
        alternatives.length?'mirror':previewCDNs.some(h=>h===host)?'supported':'unsupported'
      const key=raw+'\n'+status
      if(seen.has(key))continue
      seen.add(key)
      if(rows.length>=16){truncated=true;break}
      rows.push({host,status,line:position(at),...(alternatives.length&&{mirrors:alternatives})})
    }catch{unresolved(at)}
  }
  // Dynamic builders are not guaranteed to be enumerable, even if a
  // literal for some other resource on the same line was recognized.
  for(const match of source.matchAll(/\b(?:fetch|importScripts|import|Worker|WebSocket|EventSource)\s*\(\s*([^\r\n)]{0,2048})|\.\s*(?:src|href)\s*=\s*([^\r\n;]{0,2048})/giu)){
    const arg=(match[1]??match[2]??'').trim()
    if(!/^(["'])https?:\/\/[^"'\s]+?\1\s*(?:,|$)/iu.test(arg)){
      unresolved(match.index);break
    }
  }
  if(unresolvedAt===undefined){
    const compiled=/(?:https?:\/\/["']\s*\+|https?:\/\/[^"\x60\r\n]*\$\{)/iu.exec(source)
    if(compiled)unresolved(compiled.index)
  }
  const status=rows.some(r=>r.status==='unsupported')?'unsupported':
    unresolvedAt!==undefined||truncated||overMirrorLimit?'unresolved':rows.length?'supported':'none_detected'
  return {status,resources:rows,...(unresolvedAt!==undefined&&{unresolvedAt}),...(truncated&&{truncated:true}),
    ...(overMirrorLimit&&{mirrorLimitExceeded:true}),
    scope:kind==='svg'?'svg_external_access_disabled':'authorized_native_html_preview',
    authorization:'not_checked',connectivity:'not_checked'}
}
