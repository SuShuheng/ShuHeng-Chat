import { create } from 'zustand'
import { isNative, requestNativeLocation } from './api/nativeBridge.js'
import { normalizeLocation, provinces, type UserLocation } from './location.js'
import { hasSavedLocation, setLocation, useSettings } from './settings.js'

type Status = 'idle' | 'locating' | 'located' | 'denied' | 'unavailable'
export const useLocationAutofill = create<{ status: Status }>(() => ({ status: 'idle' }))

const administrativeName = (name: string) => name.normalize('NFKC').replace(/\s+/g, '')
const provinceName = (name: string) => administrativeName(name).replace(/(壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省|市)$/, '')
const cityName = (name: string) => administrativeName(name).replace(/(市|地区|盟)$/, '')

export const decodeLocation = (value: Record<string, unknown>): UserLocation | null => {
  if (value.status !== 'located' || typeof value.region !== 'string') return null
  const region = value.region.toUpperCase()
  if (region !== 'CN') return normalizeLocation({ region })
  const state = typeof value.province === 'string' ? provinceName(value.province) : ''
  const locality = typeof value.city === 'string' ? cityName(value.city) : ''
  const province = provinces.find(item => state && provinceName(item.name) === state) ??
    provinces.find(item => /^(11|12|31|50)0000$/.test(item.code) && provinceName(item.name) === locality)
  const city = province?.cities.find(item => locality && cityName(item.name) === locality) ??
    province?.cities.find(item => /^(11|12|31|50)0000$/.test(province.code) && cityName(item.name) === state)
  return normalizeLocation({ region, province: province?.code, city: city?.code })
}

export const autofillLocation = async (manual = false) => {
  if (!isNative || (!manual && (hasSavedLocation() || useSettings.getState().location)) ||
      useLocationAutofill.getState().status === 'locating') return
  const before = useSettings.getState().location
  const saved = hasSavedLocation()
  useLocationAutofill.setState({ status: 'locating' })
  try {
    const response = await requestNativeLocation(manual) as Record<string, unknown>
    const result = response ? decodeLocation(response) : null
    if (!result) {
      useLocationAutofill.setState({ status: response?.status === 'denied' ? 'denied' : 'unavailable' })
      return
    }
    // Do not replace a manual choice made while the permission prompt or lookup was in progress.
    if (useSettings.getState().location === before && hasSavedLocation() === saved) {
      if (manual) setLocation(result)
      else useSettings.setState({ location: result })
    }
    useLocationAutofill.setState({ status: 'located' })
  } catch {
    useLocationAutofill.setState({ status: 'unavailable' })
  }
}
