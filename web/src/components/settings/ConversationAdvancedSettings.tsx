import { SettingsDisclosure } from './SettingsDisclosure.js'
import {SettingsSwitch} from './SettingsControls.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useTranslate } from '../../i18n/index.js'
import { setThinkingDisplay, useSettings } from '../../services/settings.js'
import {setCodeAutoOpen,setCodeRenderMode,useCodePreferences} from '../../services/chat/codePreview.js'
import {setToolLimit,toolLimits,useToolLimit} from '../../services/chat/toolLoop.js'
import ui from './ModelSettings.module.css'

export function ConversationAdvancedSettings() {
  const t = useTranslate()
  const {renderMode,autoOpenHTML}=useCodePreferences()
  const limit=useToolLimit(state=>state.limit)
  const locale=useSettings(state=>state.locale)
  const toolLabel=locale==='en-US'?'Tool calls per turn':locale==='zh-TW'?'單次對話工具呼叫次數上限':'单次对话工具调用次数上限'
  const toolHint=locale==='en-US'?'All built-in tools share this limit. It resets for each message you send.':
    locale==='zh-TW'?'內建工具共用此上限；每次傳送訊息重新計算。':'内置工具共用此上限；每次发送消息重新计算。'
  const display = useSettings(state => state.thinkingDisplay)
  return (
    <SettingsDisclosure heading={t('conversationAdvancedHeading')} data-testid="conversation-advanced">
      <label className={ui.field}>
        {toolLabel}
        <SettingsSelect aria-label={toolLabel} value={limit} onValueChange={picked =>setToolLimit(Number(picked))}>
          {toolLimits.map(n=><option key={n} value={n}>{n}</option>)}
        </SettingsSelect>
      </label>
      <p className={ui.detail}>{toolHint}</p>
      <label className={ui.field}>
        {t('conversationThinkingDefault')}
        <SettingsSelect value={display} onValueChange={picked =>
          setThinkingDisplay(picked === 'collapsed' ? 'collapsed' : 'expanded')}>
          <option value="expanded">{t('conversationThinkingExpanded')}</option>
          <option value="collapsed">{t('conversationThinkingCollapsed')}</option>
        </SettingsSelect>
      </label>
      <p className={ui.detail}>{t('conversationThinkingDefaultHint')}</p>
      <label className={ui.field}>
        {t('codeRenderPreference')}
        <SettingsSelect value={renderMode} onValueChange={picked =>setCodeRenderMode(picked==='manual'?'manual':'auto')}>
          <option value="auto">{t('codeRenderAuto')}</option>
          <option value="manual">{t('codeRenderManual')}</option>
        </SettingsSelect>
      </label>
      <label className={ui.row}>
        {t('codeAutoOpenPreference')}
        <SettingsSwitch checked={autoOpenHTML} disabled={renderMode==='manual'}
          onChange={event=>setCodeAutoOpen(event.currentTarget.checked)} />
      </label>
      <p className={ui.detail}>{t('codePreviewPrivacy')}</p>
    </SettingsDisclosure>
  )
}
