import { create } from 'zustand'

const key = 'shuheng-chat:tablet-open-details'
const readOpen = (): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string').slice(0, 256) : []
  } catch { return [] }
}

export const useDetailsState = create<{ narrow: string | null; wide: string[] }>(() => ({
  narrow: null,
  wide: readOpen(),
}))

export const setDetailsOpen = (id: string, narrow: boolean, open: boolean) => {
  if (narrow) {
    useDetailsState.setState({ narrow: open ? id : null })
    return
  }
  const remaining = useDetailsState.getState().wide.filter(existing => existing !== id)
  const wide = open ? [id, ...remaining].slice(0, 256) : remaining
  useDetailsState.setState({ wide })
  try { localStorage.setItem(key, JSON.stringify(wide)) } catch { /* Keep in memory. */ }
}

export const resetMobileDetails = () => useDetailsState.setState({ narrow: null })

type Jump = { sessionId: string; messageId: string; stamp: number }
export const useBranchJump = create<{ target: Jump | null }>(() => ({ target: null }))
let jumpStamp = 0
export const jumpToBranchMessage = (sessionId: string, messageId: string) =>
  useBranchJump.setState({ target: { sessionId, messageId, stamp: ++jumpStamp } })
export const finishBranchJump = (stamp: number) =>
  useBranchJump.setState(state => state.target?.stamp === stamp ? { target: null } : state)
