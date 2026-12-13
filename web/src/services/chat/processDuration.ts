// Wall-clock duration of the whole turn process, not provider-only reasoning.
const maximumSeconds = 7 * 24 * 60 * 60
export const processSeconds = (startedAt:number, now:number) =>
  Math.max(0, Math.min(maximumSeconds, Math.floor((now - startedAt) / 1000)))
export const readProcessSeconds = (value:unknown):number|undefined =>
  typeof value==='number' && Number.isSafeInteger(value) && value>=0 && value<=maximumSeconds ? value : undefined
