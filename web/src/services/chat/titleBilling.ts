import { create } from 'zustand'
import { billingModel } from '../models/billingFields.js'

type Range = {min:number;max:number}
export type AssistanceRow = {day:string; modelLabel:string; throughMagpie:boolean; currencies:{USD?:Range;CNY?:Range}; partial:boolean}
const storeKey = 'shuheng:billing-title-assistance-v1'
const bounded = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined
const validDay = (v:unknown):v is string => typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/u.test(v)
const shape = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v)
const initialAssistance=():AssistanceRow[]=>{
  try{
    const raw=JSON.parse(localStorage.getItem(storeKey)??'[]')
    if(!Array.isArray(raw))return []
    return raw.slice(0,300).flatMap(item=>{
      if(!shape(item)||!validDay(item.day)||typeof item.throughMagpie!=='boolean'||!shape(item.currencies))return []
      const currencies:AssistanceRow['currencies']={}
      for(const key of ['USD','CNY'] as const){
        const r=item.currencies[key]
        if(shape(r)){
          const min=bounded(r.min,1_000_000),max=bounded(r.max,1_000_000)
          if(min!==undefined&&max!==undefined&&min<=max)currencies[key]={min,max}
        }
      }
      return [{day:item.day,modelLabel:billingModel(item.modelLabel)??'other-model',throughMagpie:item.throughMagpie,currencies,partial:item.partial===true}]
    })
  }catch{return []}
}
export const useBillingAssistance=create(()=>({entries:initialAssistance()}))
export const bookBillingAssistance=(row:AssistanceRow)=>{
  useBillingAssistance.setState(state=>{
    const assistance=[{...row,modelLabel:billingModel(row.modelLabel)??'other-model'},...state.entries].slice(0,300)
    try{localStorage.setItem(storeKey,JSON.stringify(assistance))}catch{ /* optional local ledger */ }
    return {entries:assistance}
  })
}
