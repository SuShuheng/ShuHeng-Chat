/** Hard cap shared by settings, stream decoding, dispatch and history. */
export const MAX_APP_TOOL_CALLS = 30
export const MAX_IMAGE_OUTPUTS_PER_CALL = 4
export const MAX_TURN_IMAGE_CANDIDATES = MAX_APP_TOOL_CALLS * MAX_IMAGE_OUTPUTS_PER_CALL

/** Exact Agent-only wire aliases. Persist and dispatch the original IDs. */
const agentAliases = ['enter_plan','submit_plan','update_todo','browser','image','select_images',
  'web_search','get_system_prompt','create_render','write_render','update_render','search_render','read_render','check_render']
const shortNames = new Set(agentAliases)
const conventional = new Map([['read_render','read'],['search_render','grep'],['write_render','write'],
  ['update_render','edit'],['check_render','check']])
const conventionalToID = new Map([...conventional].map(([id,name])=>[name,id]))
export const canonicalAgentTool = (name:string) => {
  const id=conventionalToID.get(name)??name
  return shortNames.has(id)?'shuheng_'+id:name
}
export const shortAgentTool = (name:string) => {
  const id=name.startsWith('shuheng_')?name.slice(8):name
  return shortNames.has(id)?conventional.get(id)??id:name
}
export const agentToolInstruction = (text:string) => text.replace(/\bshuheng_[a-z_]+\b/g,shortAgentTool)
