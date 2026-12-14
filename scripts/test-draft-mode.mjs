// Run with Node 24 after installing web dependencies.
import assert from 'node:assert/strict'
import {chooseDraftMode,draftIsAgent,resetDraftMode,setAgentPreference,useAgentPreferences,useDraftMode} from '../web/src/services/chat/agentPreferences.ts'

const draft=()=>useDraftMode.getState().next
setAgentPreference('enabled',false)
chooseDraftMode('agent')
assert.equal(draft(),null)
setAgentPreference('enabled',true)
assert.equal(draftIsAgent(),false)
const authority=useAgentPreferences.getState()
for(const next of ['agent','simple','agent']){
  chooseDraftMode(next)
  assert.equal(draft(),next)
  assert.equal(draftIsAgent(),next==='agent')
  assert.equal(useAgentPreferences.getState(),authority)
}
resetDraftMode()
assert.equal(draft(),null)
assert.equal(draftIsAgent(),false)
assert.equal(useAgentPreferences.getState(),authority)
chooseDraftMode('agent')
setAgentPreference('enabled',false)
setAgentPreference('enabled',true)
assert.equal(draft(),null)
assert.equal(draftIsAgent(),false)
console.log('PASS provisional choices, grant isolation, new-draft and disable resets')
