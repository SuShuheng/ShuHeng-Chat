import type {ConversationMode} from '../../services/chat/agentPreferences.js'

export function ModeGlyph({mode}:{mode:ConversationMode}){
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {mode==='simple'
      ? <path d="M20 10.8a8 7 0 0 1-8 7 9 9 0 0 1-3.5-.7L4 19l1.2-4A6.6 6.6 0 0 1 4 10.8a8 7 0 0 1 16 0Z"/>
      : <><rect x="4" y="9" width="16" height="11" rx="4"/><path d="M12 9V6M9 15h.1m5.8 0h.1M4 13H2m20 0h-2M12 2.7l.65 1.4 1.4.65-1.4.65-.65 1.4-.65-1.4-1.4-.65 1.4-.65L12 2.7Z"/></>}
  </svg>
}
