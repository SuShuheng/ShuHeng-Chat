import { SettingsDisclosure } from './SettingsDisclosure.js'
import {SettingsSwitch} from './SettingsControls.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useTranslate } from '../../i18n/index.js'
import { setThinkingDisplay, useSettings } from '../../services/settings.js'
import {setCodeAutoOpen,setCodeRenderMode,useCodePreferences} from '../../services/chat/codePreview.js'
import ui from './ModelSettings.module.css'

export function ConversationAdvancedSettings() {
  const t = useTranslate()
  const {renderMode,autoOpenHTML}=useCodePreferences()
  const display = useSettings(state => state.thinkingDisplay)
  return (
    <SettingsDisclosure heading={t('conversationAdvancedHeading')} data-testid="conversation-advanced">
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
