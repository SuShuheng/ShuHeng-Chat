import { create } from 'zustand'

const STORAGE = 'chat-demo:collapsed-session-branches'
const read = (): Set<string> => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [])
  } catch { return new Set() }
}
export const useBranchExpansion = create<{ collapsed: ReadonlySet<string> }>(() => ({ collapsed: read() }))
const set = (collapsed: Set<string>) => {
  try { localStorage.setItem(STORAGE, JSON.stringify([...collapsed])) } catch { /* in-memory fallback */ }
  useBranchExpansion.setState({ collapsed })
}
export const toggleBranch = (id: string) => {
  const next = new Set(useBranchExpansion.getState().collapsed)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  set(next)
}
export const expandBranches = (ids: Iterable<string>) => {
  const next = new Set(useBranchExpansion.getState().collapsed)
  let changed = false
  for (const id of ids) if (next.delete(id)) changed = true
  if (changed) set(next)
}
export const pruneBranches = (ids: ReadonlySet<string>) => {
  const old = useBranchExpansion.getState().collapsed
  const next = new Set([...old].filter(id => ids.has(id)))
  if (next.size !== old.size) set(next)
}
