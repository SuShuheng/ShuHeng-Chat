import { autofillLocation } from './services/locationAutofill.js'
import { isNative, initNative, updateNativeDisplayLocale, useNativeProvider } from './services/api/nativeBridge.js'
import { refreshSystemLocale, setApiKey, setThinking, useSettings } from './services/settings.js'
import { useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { prepareBillingPricing, startPricingRefresh } from './services/chat/billing.js'
import { getDefaultBinding, getModelConfig, startModelCatalog, useModelCatalog } from './services/models/catalog.js'
import { setupTheme } from './app/theme.js'
import { ensureKatex } from './services/markdown/katex.js'
import './app/theme.css'
import './app/global.css'

ensureKatex()
setupTheme()
// Keep the document and body portals in viewport pixels. Only the app layout
// changes density; this never writes the independent reply typography setting.
const applyPageZoom = (percent: number) => {
  document.documentElement.style.setProperty('--app-page-zoom', String(percent / 100))
}
applyPageZoom(useSettings.getState().pageZoom)
useSettings.subscribe((next, prev) => {
  if (next.pageZoom !== prev.pageZoom) applyPageZoom(next.pageZoom)
})
if (isNative) {
  startPricingRefresh()
  const warmSelectedPrices = () => {
    const native=useNativeProvider.getState().status
    if (native?.officialKeyReady) prepareBillingPricing('official','deepseek-flash',{connectionId:'deepseek',epoch:native.epoch})
    const { ready, favorites } = useModelCatalog.getState()
    if (!ready) return
    const current = getDefaultBinding()
    for (const selection of current ? [current, ...favorites] : favorites) {
      const config = getModelConfig(selection)
      if (config) prepareBillingPricing(config.kind === 'official' ? 'official' : 'custom', config.modelId, {base:config.base,kind:config.kind,connectionId:config.connectionId,epoch:useNativeProvider.getState().status?.epoch})
    }
  }
  useModelCatalog.subscribe((next, previous) => {
    if (next.ready !== previous.ready || next.favorites !== previous.favorites ||
        next.defaultRef !== previous.defaultRef || next.connections !== previous.connections) warmSelectedPrices()
  })
  useNativeProvider.subscribe((next,previous)=>{
    if (next.status?.epoch!==previous.status?.epoch || next.status?.officialKeyReady!==previous.status?.officialKeyReady) warmSelectedPrices()
  })
  warmSelectedPrices()
}
const syncDisplayLocale = (state: ReturnType<typeof useSettings.getState>) => {
  document.documentElement.lang = state.locale
  if (isNative) void updateNativeDisplayLocale(state.localePreference).catch(() => {})
}
useSettings.subscribe((state, previous) => {
  if (state.locale !== previous.locale || state.localePreference !== previous.localePreference) syncDisplayLocale(state)
})
syncDisplayLocale(useSettings.getState())
window.addEventListener('languagechange', refreshSystemLocale)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshSystemLocale()
})
void initNative(status => {
  setApiKey(status?.ready ? 'stored-in-device-keychain' : null)
  if (status?.mode === 'custom' && !status.registry) {
    setThinking(false)
  }
}).then(() => {
  syncDisplayLocale(useSettings.getState())
  void startModelCatalog()
  return autofillLocation()
}).catch(() => {})

function ReadyApp() {
  useLayoutEffect(()=>{
    const bridge=window as Window & {seekDeckUIReady?:boolean}
    bridge.seekDeckUIReady=true
    return ()=>{bridge.seekDeckUIReady=false}
  },[])
  return <App />
}
createRoot(document.getElementById('root') as HTMLElement).render(<ReadyApp />)
