import { diagnosticFeature } from '../../services/diagnosticActions.js'
import { isNative } from '../../services/api/nativeBridge.js'
import { showToast } from '../base/toastState.js'
import { create } from 'zustand'
import { useSettings } from '../../services/settings.js'

/** 可直接打开的设置分组。 */
export type SettingsSection = 'general' | 'data' | 'provider' | 'conversation' | 'tools' | 'image' | 'search' | 'documents' | 'about' | 'developer' | 'billing'

/** 设置弹窗：侧边栏底部、没有 API Key 时的操作与 401 提示都可以打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: null as SettingsSection | null,
  requestId: 0,
}))

export const openSettings = (section: SettingsSection | null = null) => {
  diagnosticFeature('settingsOpen')
  useSettingsDialog.setState((state) => ({ open: true, section, requestId: state.requestId + 1 }))
}

export const closeSettings = () => useSettingsDialog.setState({ open: false })

/** 没有 API Key 时打开设置并选中 API Key 所在的「数据管理」，返回是否已有 Key */
export const ensureApiKey = () => {
  if (useSettings.getState().apiKey) {
    return true
  }
  if (isNative) showToast({ key: 'providerMissing', type: 'error' })
  else openSettings('data')
  return false
}
