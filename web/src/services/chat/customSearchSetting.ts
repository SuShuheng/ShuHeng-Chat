import { create } from 'zustand'

// Separate opt-in: enabling search in official conversations cannot start
// sending custom-provider questions to DeepSeek when the user switches models.
const key = 'chat-demo:custom-deepseek-search'
const initial = () => {
  try { return localStorage.getItem(key) === 'true' } catch { return false }
}
export const useCustomSearch = create<{ enabled: boolean }>(() => ({ enabled: initial() }))
export const setCustomSearch = (enabled: boolean) => {
  try { localStorage.setItem(key, String(enabled)) } catch { /* keep session state */ }
  useCustomSearch.setState({ enabled })
}
