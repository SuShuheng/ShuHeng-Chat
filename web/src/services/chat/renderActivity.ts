import {create} from 'zustand'
import type {RenderActivity} from './renderArtifacts.js'

/** Device-local transient UI only; independent of the durable message. */
const empty:readonly RenderActivity[]=[]
const useActivity=create<Record<string,readonly RenderActivity[]>>(()=>({}))
export const useRenderActivity=(id:string)=>useActivity(state=>Object.hasOwn(state,id)?state[id]!:empty)
export function showRenderActivity(id:string,rows:readonly RenderActivity[]) {
  if(rows.length)useActivity.setState({[id]:rows})
  else if(Object.hasOwn(useActivity.getState(),id))useActivity.setState(state=>{
    const reduced={...state};delete reduced[id];return reduced
  },true)
}
