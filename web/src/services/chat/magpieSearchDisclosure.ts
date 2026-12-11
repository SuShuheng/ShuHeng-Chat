const storageKey = 'chat-demo:magpie-search-disclosure-v1'
let claimedThisRun = false

/** One-time disclosure, scoped to this app's local data rather than a chat. */
export function claimMagpieSearchDisclosure() {
  if (claimedThisRun) return false
  claimedThisRun = true
  try {
    if (localStorage.getItem(storageKey) === 'true') return false
    localStorage.setItem(storageKey, 'true')
  } catch {
    // Keep the in-memory guard when local storage is unavailable.
  }
  return true
}
