import {sendNativeMessage} from '../../api/nativeBridge.js'
import type {SyncAsset} from '../db.js'
import { objectName } from './protocol.js'

export type Transfer=(direction:'upload'|'download',bytes?:number,total?:number)=>void
export const CHUNK=384*1024
export const serialize=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value))
export const deserialize=(data:Uint8Array)=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)) as unknown
export const base64=(bytes:Uint8Array):string=>{
  let value=''
  for(let i=0;i<bytes.length;i+=8192)value+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(value)
}
export const unbase64=(data:string):Uint8Array<ArrayBuffer>=>Uint8Array.from(atob(data),c=>c.charCodeAt(0))
type Result={code:number;etag?:string;body?:string;eventCorrupt?:boolean}
export interface Dav {
  get(name:string,etag?:string):Promise<Result>
  put(name:string,body:Uint8Array,etag?:string):Promise<Result>
  name(body:Uint8Array):Promise<string>
}
export const nativeDav=(scope:string):Dav=>({
  get:(name,etag)=>sendNativeMessage({op:'chatSyncGet',scope,name,...(etag&&{etag})}) as Promise<Result>,
  put:(name,body,etag)=>sendNativeMessage({op:'chatSyncPut',scope,name,body:base64(body),...(etag&&{etag})}) as Promise<Result>,
  name:(body)=>sendNativeMessage({op:'chatSyncObjectName',scope,body:base64(body)}) as Promise<string>,
})
export const putObject=async (dav:Dav,body:Uint8Array,seen:Set<string>)=>{
  const id=await dav.name(body)
  if(!objectName(id))throw Error('dav-format')
  if(!seen.has(id)){
    const r=await dav.put(id,body)
    if(![200,201,204,412].includes(r.code))throw Error('dav-write')
    seen.add(id)
  }
  return id
}
export const getObject=async (dav:Dav,id:string)=>{
  if(!objectName(id))throw Error('dav-format')
  const r=await dav.get(id)
  if(r.code!==200||r.body===undefined)throw Error('dav-missing-object')
  const plain=unbase64(r.body)
  if(await dav.name(plain)!==id)throw Error('dav-format')
  return plain
}
export const uploadAsset=async (dav:Dav,blob:Blob,seen:Set<string>,report:Transfer):Promise<SyncAsset>=>{
  if(blob.size>160*1024*1024)throw Error('dav-size')
  const parts:string[]=[]
  const type=blob.type.split(';')[0].toLowerCase()
  report('upload',0,blob.size)
  for(let i=0;i<blob.size;i+=CHUNK){
    const part=blob.slice(i,i+CHUNK)
    parts.push(await putObject(dav,new Uint8Array(await part.arrayBuffer()),seen))
    report('upload',i+part.size,blob.size)
  }
  return {parts,size:blob.size,type}
}
export const downloadAsset=async (dav:Dav,asset:SyncAsset,report:Transfer):Promise<Blob>=>{
  const parts:Uint8Array<ArrayBuffer>[]=[]
  let bytes=0
  report('download',0,asset.size)
  for(const id of asset.parts){
    const chunk=await getObject(dav,id)
    bytes+=chunk.length
    if(bytes>asset.size||chunk.length>CHUNK)throw Error('dav-format')
    parts.push(chunk)
    report('download',bytes,asset.size)
  }
  if(bytes!==asset.size)throw Error('dav-format')
  return new Blob(parts,{type:asset.type})
}
