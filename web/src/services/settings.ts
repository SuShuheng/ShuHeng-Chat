import { create } from 'zustand'
import { isNative } from './api/nativeBridge.js'
import type { TtsVoice } from './api/speech.js'
import { normalizeLocation, type UserLocation } from './location.js'

export type Locale = 'zh-CN' | 'zh-TW' | 'en-US'
export type LocalePreference = Locale | 'auto'

export const resolveSystemLocale = (language: string): Locale => {
  const parts = language.trim().toLowerCase().replaceAll('_', '-').split('-')
  if (parts[0] !== 'zh') return 'en-US'
  if (parts.includes('hans')) return 'zh-CN'
  return parts.some(part => ['hant', 'tw', 'hk', 'mo'].includes(part)) ? 'zh-TW' : 'zh-CN'
}
const uiSystemLocale = (): Locale =>
  resolveSystemLocale(typeof navigator === 'undefined' ? 'en' : navigator.language)


/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'
export const textSizes = [85, 100, 115, 130, 150] as const
export type TextSize = typeof textSizes[number]
const parseTextSize = (value: unknown): TextSize =>
  textSizes.find(size => String(size) === String(value)) ?? 100

export const pageZoomSteps = [70, 80, 90, 100, 110, 120] as const
type PageZoom = typeof pageZoomSteps[number]

/** Snap legacy slider values to the nearest step; ties use the larger size. */
const parsePageZoom = (value: number): PageZoom => {
  if (!Number.isFinite(value) || value < pageZoomSteps[0] || value > pageZoomSteps[pageZoomSteps.length - 1]!) return 100
  return pageZoomSteps.find(step => step === Math.round(value / 10) * 10) ?? 100
}

export type ThinkingDisplay = 'expanded' | 'collapsed'

/** 本机设置，存 localStorage：API Key、语言、主题、位置、朗读音色、深度思考与智能搜索开关、侧边栏收起状态 */
type Settings = {
  apiKey: string | null
  locale: Locale
  localePreference: LocalePreference
  themePreference: ThemePreference
  textSize: TextSize
  pageZoom: PageZoom
  location: UserLocation | null
  shareLocation: boolean
  ttsVoice: TtsVoice
  thinking: boolean
  thinkingDisplay: ThinkingDisplay
  search: boolean
  siderCollapsed: boolean
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  shareLocation: 'chat-demo:share-location',
  themePreference: 'chat-demo:theme-preference',
  textSize: 'chat-demo:text-size',
  pageZoom: 'chat-demo:page-zoom',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  thinkingDisplay: 'chat-demo:thinking-display',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocalePreference = (): LocalePreference => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'zh-TW' || saved === 'en-US') return saved
  return 'auto'
}
const resolveLocale = (preference: LocalePreference): Locale => preference === 'auto' ? uiSystemLocale() : preference

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location || isNative) {
      return location
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const initialPageZoom = (): PageZoom => {
  const stored = read(KEYS.pageZoom)
  const zoom = parsePageZoom(Number(stored))
  if (stored !== null && stored !== String(zoom)) write(KEYS.pageZoom, String(zoom))
  return zoom
}

const savedLocale = initialLocalePreference()
export const useSettings = create<Settings>(() => ({
  apiKey: isNative ? null : read(KEYS.apiKey),
  locale: resolveLocale(savedLocale),
  localePreference: savedLocale,
  location: initialLocation(),
  shareLocation: !isNative || read(KEYS.shareLocation) === 'true',
  themePreference: initialThemePreference(),
  textSize: parseTextSize(read(KEYS.textSize)),
  pageZoom: initialPageZoom(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  thinkingDisplay: read(KEYS.thinkingDisplay) === 'collapsed' ? 'collapsed' : 'expanded',
  search: read(KEYS.search) !== 'false',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
}))

export const setLocale = (localePreference: LocalePreference) => {
  write(KEYS.locale, localePreference)
  useSettings.setState({ localePreference, locale: resolveLocale(localePreference) })
}

export const refreshSystemLocale = () => {
  const { localePreference, locale } = useSettings.getState()
  if (localePreference === 'auto') {
    const resolved = uiSystemLocale()
    if (locale !== resolved) useSettings.setState({ locale: resolved })
  }
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  // Native users can clear a saved location without re-enabling auto-fill on the next launch.
  write(KEYS.location, location || isNative ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const hasSavedLocation = () => read(KEYS.location) !== null

export const setShareLocation = (value: boolean) => {
  write(KEYS.shareLocation, String(value))
  useSettings.setState({ shareLocation: value })
}

export const setTextSize = (value: number) => {
  const textSize = parseTextSize(value)
  write(KEYS.textSize, String(textSize))
  useSettings.setState({ textSize })
}

/** Client coordinates and DOMRect are visual; CSS transforms and scrollTop are local. */
export const pageZoomRatio = () => useSettings.getState().pageZoom / 100

export const setPageZoom = (value: number) => {
  const pageZoom = parsePageZoom(value)
  write(KEYS.pageZoom, String(pageZoom))
  useSettings.setState({ pageZoom })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setApiKey = (apiKey: string | null) => {
  if (!isNative) write(KEYS.apiKey, apiKey)
  useSettings.setState({ apiKey })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setThinkingDisplay = (thinkingDisplay: ThinkingDisplay) => {
  write(KEYS.thinkingDisplay, thinkingDisplay)
  useSettings.setState({ thinkingDisplay })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}
