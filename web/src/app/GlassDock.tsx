import { useSettings } from '../services/settings.js'

export type Page = 'history' | 'chat' | 'tree' | 'settings'
const pages: Page[] = ['history','chat','tree','settings']
const labels = {
  'zh-CN':['历史','对话','分支','设置'],
  'zh-TW':['歷史','對話','分支','設定'],
  'en-US':['History','Chat','Tree','Settings'],
}

function Glyph({page, selected}:{page:Page; selected:boolean}) {
  return <svg role="presentation" width="22" height="22" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={selected ? 2 : 1.65} strokeLinecap="round" strokeLinejoin="round">
    {page==='history' ? <><path d="M3.5 11a8.6 8.6 0 1 1 1.8 6.5M3 6v5h5" />
      <path d="M12 7v5l3.3 2" /></> :
    page==='chat' ? <path fill={selected?'currentColor':'none'} d="M21 11.6A8.6 8.6 0 0 1 12 20a10 10 0 0 1-4.6-1L3 20.5l1.2-4.4A8.1 8.1 0 0 1 3 11.6a9 8.5 0 0 1 18 0Z"/> :
    page==='tree' ? <><path d="M6 4v11m0 0c0-5 12 0 12-7" />
      <g fill={selected?'currentColor':'none'}><circle cx="18" cy="5.5" r="2.7"/><circle cx="6" cy="18" r="2.7"/></g></> :
    <><path d="m10.3 2-1 2.3-2 .9-2.4-.8-2.1 3.5 1.8 2-.1 3.3L3 15.5 5.3 19l2.3-.6 2.1 1.1.6 2.1h3.6l.9-2.3 2.1-1 2.2.6 2.1-3.5-1.7-2v-3L21 8l-2.1-3.4-2.3.6-2.1-1L13.7 2Z"/>
      <circle cx="12" cy="12" r="3.1" fill={selected?'currentColor':'none'} /></>}
  </svg>
}

export function GlassDock({page,go,historyExpanded}:{page:Page; go:(page:Page)=>void; historyExpanded?:boolean}) {
  const locale = useSettings(s=>s.locale)
  return <nav className="glass-dock" aria-label={locale==='en-US'?'Main':'主导航'}>
    <div className="glass-rail glass-surface" data-active={page}>
      <div aria-hidden="true" className="glass-lens" style={{left:(pages.indexOf(page)*20)+'%'}}><i key={page}/></div>
      {pages.map((id,i)=><button type="button" data-glass-tab={id} key={id}
        aria-current={page===id?'page':undefined}
        aria-expanded={id==='history'?historyExpanded:undefined}
        aria-controls={id==='history'&&historyExpanded?'tablet-history-panel':undefined} aria-label={labels[locale][i]} onClick={()=>go(id)}>
        <Glyph page={id} selected={page===id || (id==='history' && !!historyExpanded)}/><span>{labels[locale][i]}</span>
      </button>)}
    </div>
  </nav>
}
