import {setAgentPreference,useAgentPreferences} from '../../services/chat/agentPreferences.js'
import {useSettings} from '../../services/settings.js'
import { SettingsDisclosure } from './SettingsDisclosure.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useState, useSyncExternalStore } from 'react'
import { useAutoReadConsent } from '../session/AutoReadConsent.js'
import { SettingsSwitch } from './SettingsControls.js'
import { readAutoReadEnabled, subscribeAutoReadEnabled } from '../../services/speech/autoRead.js'
import { Button } from '../base/Button.js'
import {
  availableEfforts, bindingKey, getDefaultBinding, getCatalogModel, getModelConfig, sameBinding,
  setDefaultBinding, setTitleBinding, setModelEffort, startModelCatalog, useModelCatalog, type Effort,
} from '../../services/models/catalog.js'
import { ConversationAdvancedSettings } from './ConversationAdvancedSettings.js'
import { useModelText } from './modelStrings.js'
import ui from './ModelSettings.module.css'

function AgentSettings(){
  const state=useAgentPreferences()
  const locale=useSettings(s=>s.locale)
  const words=locale==='en-US'?['Agent','Allow the browser tool','Allow online resources','Choose Chat or Agent in a new conversation. It is locked on first send. Disabling Agent stops active tasks.','Only approved sources. No account or device access.']:
    locale==='zh-TW'?['智能代理','允許瀏覽器工具','允許瀏覽器連網','新對話可選聊天或智能代理模式，首次傳送後鎖定。關閉智能代理會停止執行中的任務。','只開放受支援的來源，不共用登入或裝置資料。']:
      ['智能代理','允许浏览器工具','允许浏览器联网','新对话可选聊天或智能代理模式，首次发送后锁定。关闭智能代理会停止正在执行的任务。','只开放受支持的来源，不共享登录或设备数据。']
  return <section data-settings-disclosure className={ui.card} data-testid="agent-settings">
    {(['enabled','browser','network'] as const).map((field,i)=>
      (i===0||state.enabled&&(i===1||state.browser))&&<label className={ui.row} key={field}>
        <span style={{fontWeight:i===0?550:400}}>{words[i]}</span><SettingsSwitch data-agent-setting={field} checked={state[field]} onChange={e=>setAgentPreference(field,e.currentTarget.checked)}/>
      </label>)}
    {state.enabled&&<p className={ui.detail}>{words[3]} {state.browser&&words[4]}</p>}
  </section>
}

function ConversationInteractionSettings() {
  const t = useModelText()
  const { request, permissionDialog } = useAutoReadConsent()
  const autoRead = useSyncExternalStore(subscribeAutoReadEnabled, readAutoReadEnabled)
  return <SettingsDisclosure heading={t('interactionSection')} data-testid="conversation-interaction">
    <label className={ui.row}>
      {t('autoReadReplies')}
      <SettingsSwitch checked={autoRead} onChange={event => request(event.currentTarget.checked)} />
    </label>
    <p className={ui.detail}>{t('autoReadRepliesHint')}</p>
    {permissionDialog}
  </SettingsDisclosure>
}

export const ConversationSettings = ({ showModels }: { showModels: () => void }) => {
  const t = useModelText()
  const state = useModelCatalog()
  const binding = getDefaultBinding()
  const [effortSelection, setEffortSelection] = useState('')
  const selection = state.favorites.find(item => bindingKey(item) === effortSelection) ?? binding
  const config = selection ? getModelConfig(selection) : undefined
  const selected = binding ? bindingKey(binding) : ''
  const listed = state.favorites.some(item => sameBinding(item, binding))
  const model = selection ? getCatalogModel(state, selection) : undefined
  const available = availableEfforts(model || undefined)
  const options = (mode: 'ordinary' | 'deep') => {
    const current = mode === 'ordinary' ? config?.ordinaryEffort : config?.deepEffort
    return (
    <>
      {mode === 'ordinary' && config?.canDisableThinking ? <option value="off">{t('effortOff')} (off)</option> : null}
      {current && (mode === 'ordinary' ? config?.ordinaryEffortInvalid : config?.deepEffortInvalid) ?
        <option value={current} disabled>{current === 'off' ? t('effortOff') : current} · {t('effortChanged')}</option> : null}
      {available.map(effort => <option key={effort} value={effort}>{effort}</option>)}
    </>
    )
  }
  if (!state.ready) {
    return <section className={ui.section}>
      <p>{t(state.attempted ? 'registryFailed' : 'working')}</p>
      {state.attempted ? <Button size="m" onClick={() => void startModelCatalog(true)}>{t('retry')}</Button> : null}
      <ConversationInteractionSettings />
      <AgentSettings />
      <ConversationAdvancedSettings />
    </section>
  }
  return <section className={ui.section}>
    <h2>{t('conversation')}</h2>
    <SettingsDisclosure heading={t('modelSection')} data-testid="conversation-model">
      <label className={ui.field}>
        {t('modelDefault')}
        <SettingsSelect aria-label={t('modelDefault')} value={selected} onValueChange={picked => {
          const choice = state.favorites.find(item => bindingKey(item) === picked)
          if (choice) { setDefaultBinding(choice); setEffortSelection('') }
        }}>
          <option value="" disabled>{t('modelChoose')}</option>
          {binding && !listed ? <option value={selected} disabled>{getModelConfig(binding)?.label ?? binding.modelId} · {t('inherited')}</option> : null}
          {state.connections.map(connection => {
            const entries = state.favorites.filter(item => item.connectionId === connection.id)
            return entries.length ? <optgroup key={connection.id} label={connection.label}>
              {entries.map(item => <option key={bindingKey(item)} value={bindingKey(item)}>{getModelConfig(item)?.label ?? item.modelId}</option>)}
            </optgroup> : null
          })}
        </SettingsSelect>
      </label>
      <p className={ui.detail}>{t('modelDefaultNote')}</p>
      <label className={ui.field}>
        {t('titleModel')}
        <SettingsSelect aria-label={t('titleModel')} value={state.titleRef ? bindingKey(state.titleRef) : ''} onValueChange={picked => {
          const value = picked
          if (value === '') setTitleBinding()
          else {
            const choice = state.favorites.find(item => bindingKey(item) === value)
            if (choice) setTitleBinding(choice)
          }
        }}>
          <option value="">{t('titleFollow')}</option>
          {state.titleRef && !state.favorites.some(item => sameBinding(item, state.titleRef)) ?
            <option value={bindingKey(state.titleRef)} disabled>{state.titleRef.label ?? state.titleRef.modelId}</option> : null}
          {state.connections.map(connection => {
            const entries = state.favorites.filter(item => item.connectionId === connection.id)
            return entries.length ? <optgroup key={connection.id} label={connection.label}>
              {entries.map(item => <option key={bindingKey(item)} value={bindingKey(item)}>{getModelConfig(item)?.label ?? item.modelId}</option>)}
            </optgroup> : null
          })}
        </SettingsSelect>
      </label>
      <p className={ui.detail}>{t('titleModelNote')}</p>
      {!state.favorites.length ? <div className={ui.row}><span>{t('modelFavoriteFirst')}</span>
        <Button size="m" variant="outlined" onClick={showModels}>{t('models')}</Button></div> : null}
    </SettingsDisclosure>
    <SettingsDisclosure heading={t('effortSection')} data-testid="conversation-effort">
      {selection && config ? <>
        {state.favorites.some(item => !sameBinding(item, binding)) ? <label className={ui.field}>
          {t('effortModel')}
          <SettingsSelect aria-label={t('effortModel')} value={effortSelection} onValueChange={picked => setEffortSelection(picked)}>
            <option value="">{t('modelDefault')}</option>
            {state.favorites.filter(item => !sameBinding(item, binding)).map(item => {
              const metadata = getModelConfig(item)
              return <option key={bindingKey(item)} value={bindingKey(item)}>
                {(metadata?.providerLabel ?? item.providerLabel) ? (metadata?.providerLabel ?? item.providerLabel) + ' · ' : ''}
                {metadata?.label ?? item.modelId}
              </option>
            })}
          </SettingsSelect>
        </label> : null}
        <div className={ui.columns}>
          <label className={ui.field}>{t('ordinary')}
            <SettingsSelect aria-label={t('ordinary')} value={config.ordinaryEffort ?? ''} onValueChange={picked => setModelEffort(selection, 'ordinary', picked as Effort)}>
              <option value="" disabled>{t('effortDefault')}</option>
              {options('ordinary')}
            </SettingsSelect>
          </label>
          <label className={ui.field}>{t('deep')}
            <SettingsSelect aria-label={t('deep')} value={config.deepEffort ?? ''} onValueChange={picked => setModelEffort(selection, 'deep', picked as Effort)}>
              <option value="" disabled>{t('effortDefault')}</option>
              {options('deep')}
            </SettingsSelect>
          </label>
        </div>
        <p className={ui.detail}>{t('effortNote')}</p>
        {model?.efforts === undefined ? <p className={ui.detail}>{t('effortUnknown')}</p> : null}
        {config.canDisableThinking ? <p className={ui.detail}>{t('closeThinking')}</p> : null}
      </> : <p className={ui.detail}>{t('modelFavoriteFirst')}</p>}
    </SettingsDisclosure>
    <ConversationInteractionSettings />
    <AgentSettings />
      <ConversationAdvancedSettings />
  </section>
}
