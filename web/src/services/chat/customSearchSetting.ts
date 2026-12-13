import { create } from 'zustand'

// Search defaults on; respect the independently saved custom-provider opt-out.
const key = 'chat-demo:custom-deepseek-search'
const initial = () => {
  try { return localStorage.getItem(key) !== 'false' } catch { return false }
}
export const useCustomSearch = create<{ enabled: boolean }>(() => ({ enabled: initial() }))
export const setCustomSearch = (enabled: boolean) => {
  try { localStorage.setItem(key, String(enabled)) } catch { /* keep session state */ }
  useCustomSearch.setState({ enabled })
}
