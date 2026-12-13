import { diagnosticFeature } from '../diagnosticActions.js'
import { create } from 'zustand'

export const DEFAULT_IMAGE_MODEL = 'codex/gpt-image-2'
export const IMAGE_SIZES = ['1024x1024', '1536x1024', '1024x1536'] as const

type Size = (typeof IMAGE_SIZES)[number]
export type ImageComplexity = 'low' | 'medium' | 'high'
export type ImageSettings = {
  provider: 'magpie'
  model: string
  size?: string
  complexity?: ImageComplexity
}
type Preferences = Pick<ImageSettings, 'model'> & { size?: Size; backgroundRecovery?: boolean }
const PREFS_KEY = 'chat-demo:image-generation-v1'

export const validImageModel = (value: string) =>
  value.length <= 256 && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.:+-]+)+$/.test(value)

const storedImageSettings = (): Preferences => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')
    if (value && typeof value === 'object') {
      const { model, size, backgroundRecovery } = value as Partial<Preferences>
      return {
        model: typeof model === 'string' && validImageModel(model) ? model : DEFAULT_IMAGE_MODEL,
        size: size && IMAGE_SIZES.includes(size) ? size : undefined,
        backgroundRecovery: backgroundRecovery === true,
      }
    }
  } catch { /* use defaults if local storage is unavailable */ }
  return { model: DEFAULT_IMAGE_MODEL }
}
export const useImageSettings = create<Preferences>(storedImageSettings)

const update = (prefs: Partial<Preferences>) => {
  useImageSettings.setState(prefs)
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(useImageSettings.getState())) } catch { /* in-memory settings still apply */ }
}
export const setImageModel = (value: string) => {
  diagnosticFeature('imageSettings','started')
  const model = value.trim()
  if (!validImageModel(model)) return false
  if (model !== useImageSettings.getState().model) update({ model })
  return true
}
export const setImageBackgroundRecovery = (enabled:boolean) => update({backgroundRecovery:enabled})
export const setImageResolution = (value: string) => {
  diagnosticFeature('imageSettings','started')
  if (value === '') update({ size: undefined })
  else if (IMAGE_SIZES.includes(value as Size)) update({ size: value as Size })
}
export const getImageSettings = (): ImageSettings => {
  const { model, size } = useImageSettings.getState()
  return {
    provider: 'magpie',
    model,
    ...(size ? { size } : {}),
  }
}
