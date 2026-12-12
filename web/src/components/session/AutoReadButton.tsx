import { useSettings } from '../../services/settings.js'
import { useAutoReadEnabled } from '../../services/speech/autoRead.js'
import { useReadAloud } from '../../services/speech/readAloud.js'
import { useAutoReadConsent } from './AutoReadConsent.js'
import { IconButton } from '../base/IconButton.js'
import './autoReadButton.css'

export const AutoReadButton = ({ narrow }: { narrow: boolean }) => {
  const enabled = useAutoReadEnabled()
  const { request, permissionDialog } = useAutoReadConsent()
  const playing = useReadAloud(state=>state.mode==='auto' && state.status==='playing')
  const locale=useSettings(state=>state.locale)
  const state = !enabled?'off':playing?'playing':'on'
  const label=locale==='en-US'?'Automatically read replies':locale==='zh-TW'?'自動朗讀正文':'自动朗读正文'
  const description=locale==='en-US'?'Reading aloud':locale==='zh-TW'?'正在朗讀':'正在朗读'
  return <><IconButton id="chat-auto-read" data-auto-read-state={state} size={narrow?'xl':'m'}
    tone="primary" aria-label={label} aria-pressed={enabled} aria-description={playing&&enabled ? description : undefined}
    onClick={()=>request(!enabled)}
    icon={<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 9v6H7l5 4V5L7 9z"/>
      {enabled ? <><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.7 6.2a8 8 0 0 1 0 11.6"/></>
        : <path d="M5 3.5l15 17"/>}
    </svg>} />{permissionDialog}</>
}
