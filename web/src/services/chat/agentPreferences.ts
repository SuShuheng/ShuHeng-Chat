import {create} from 'zustand'

export type ConversationMode='simple'|'agent'
type Preferences={enabled:boolean;browser:boolean;network:boolean}
const key='chat-demo:agent-scope-v1'
function read():Preferences {
  try{
    const value=JSON.parse(localStorage.getItem(key)??'null')
    return {enabled:value?.enabled===true,browser:value?.browser===true,network:value?.network===true}
  }catch{return {enabled:false,browser:false,network:false}}
}
export const useAgentPreferences=create<Preferences>(()=>read())
// A draft is provisional, not a grant. Changing it must not invalidate the
// preference snapshot held by an in-flight browser request in another chat.
export const useDraftMode=create<{next:ConversationMode|null}>(()=>({next:null}))
export const resetDraftMode=()=>useDraftMode.setState({next:null})
export const chooseDraftMode=(mode:ConversationMode)=>{
  if(agentEnabled())useDraftMode.setState({next:mode})
}
export const draftIsAgent=()=>agentEnabled()&&useDraftMode.getState().next==='agent'
export const agentEnabled=()=>useAgentPreferences.getState().enabled
export const browserEnabled=()=>agentEnabled()&&useAgentPreferences.getState().browser
export const browserNetworkEnabled=()=>browserEnabled()&&useAgentPreferences.getState().network
export function setAgentPreference(name:keyof Preferences,checked:boolean){
  const state=useAgentPreferences.getState()
  const updated={enabled:state.enabled,browser:state.browser,network:state.network,[name]:checked}
  if(!updated.enabled)updated.browser=false
  if(!updated.browser)updated.network=false
  if(!updated.enabled)resetDraftMode()
  useAgentPreferences.setState(updated)
  try{localStorage.setItem(key,JSON.stringify(updated))}catch{/* Session only */}
}
