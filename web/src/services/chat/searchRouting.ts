import { diagnosticFeature } from '../diagnosticActions.js'
import { create } from 'zustand'
import type { Connection } from '../models/catalog.js'

export const searchModes = ['follow', 'deepseek', 'magpie'] as const
export type SearchMode = typeof searchModes[number]
type SearchPreference = {mode:SearchMode; gatewayId?:string}
const storageKey='chat-demo:web-search-route-v1'
const load = ():SearchPreference => {
  try {
    const data=JSON.parse(localStorage.getItem(storageKey)??'null')
    if(data && searchModes.includes(data.mode))
      return {mode:data.mode,gatewayId:typeof data.gatewayId==='string'&&data.gatewayId.length<=128?data.gatewayId:undefined}
  } catch { /* corrupt or unavailable storage */ }
  return {mode:'follow'}
}
export const useSearchRouting=create<SearchPreference>(load)
const save=(next:SearchPreference)=>{
  useSearchRouting.setState(next,true)
  try { localStorage.setItem(storageKey,JSON.stringify(next)) } catch { /* session preference still works */ }
}
export const setSearchMode=(mode:SearchMode)=>{ diagnosticFeature('searchSettings'); save({...useSearchRouting.getState(),mode}) }
export const setSearchGateway=(gatewayId:string)=>{ diagnosticFeature('searchSettings'); save({...useSearchRouting.getState(),gatewayId:gatewayId||undefined}) }

type SearchPlan =
  | {kind:'inline'}
  | {kind:'deepseek'; ready:boolean}
  | {kind:'magpie'; gateway?:Connection}

export const resolveSearchPlan=(
  preference:SearchPreference,
  connections:readonly Connection[],
  chat:{connectionId?:string;official:boolean;model?:string},
  officialReady:boolean,
):SearchPlan=>{
  const magpie=connections.filter(c=>c.kind==='magpie')
  const bound=magpie.find(c=>c.id===chat.connectionId)
  if(preference.mode==='deepseek')return {kind:'deepseek',ready:officialReady}
  if(preference.mode==='magpie'){
    const ready=magpie.filter(c=>c.hasKey)
    const gateway=preference.gatewayId ? ready.find(c=>c.id===preference.gatewayId)
      : bound?.hasKey ? bound : ready.length===1 ? ready[0] : undefined
    return {kind:'magpie',gateway}
  }
  if(bound)return {kind:'magpie',gateway:bound.hasKey?bound:undefined}
  if(chat.official && chat.model==='deepseek-flash')return {kind:'inline'}
  return {kind:'deepseek',ready:officialReady}
}
