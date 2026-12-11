import { diagnosticFeature } from '../../services/diagnosticActions.js'
import { create } from 'zustand'

const storageKey = 'shuheng-chat:pinned-sessions'
const readPins = (): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    return Array.isArray(value) ? [...new Set(value.filter((value): value is string => typeof value === 'string'))] : []
  } catch {
    return []
  }
}

export const usePinnedSessions = create<{ ids: string[] }>(() => ({ ids: readPins() }))

const writePins = (ids: string[]) => {
  usePinnedSessions.setState({ ids })
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids))
  } catch { /* Persistence unavailable; this session still retains its pin state. */ }
}

export const setPinnedSessions = (ids: readonly string[], pinned: boolean) => {
  if(ids.length)diagnosticFeature("chatPin")
  const previous = usePinnedSessions.getState().ids
  if (pinned) {
    const existing = new Set(previous)
    writePins([...ids.filter(id => !existing.has(id)), ...previous])
  } else {
    const removed = new Set(ids)
    writePins(previous.filter(id => !removed.has(id)))
  }
}

export const prunePinnedSessions = (valid: ReadonlySet<string>) => {
  const current = usePinnedSessions.getState().ids
  const next = current.filter(id => valid.has(id))
  if (next.length !== current.length) writePins(next)
}
