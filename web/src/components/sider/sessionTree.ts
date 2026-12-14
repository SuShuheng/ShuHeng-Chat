import type { SessionSummary } from '../../services/chat/types.js'

type Row = { session: SessionSummary; depth: number; hasChildren: boolean }

// A normal branch has one parent. Imported history may be missing parents or
// contain cycles; malformed links become roots rather than hiding the chats.
export const buildSessionTree = (sessions: SessionSummary[], pinOrder: string[]) => {
  const byId = new Map(sessions.map(session => [session.id, session]))
  const parent = new Map<string, string>()
  for (const session of byId.values()) {
    const id = session.branch?.parentSessionId
    const ancestor = id ? byId.get(id) : undefined
    // Invalid cross-mode links must not put a chat under the Agent heading or vice versa.
    if (ancestor && ancestor.id !== session.id && ancestor.agentMode === session.agentMode) {
      parent.set(session.id, ancestor.id)
    }
  }
  const seen = new Set<string>()
  for (const { id } of byId.values()) {
    if (seen.has(id)) continue
    const path = new Set<string>()
    let current: string | undefined = id
    while (current !== undefined && !seen.has(current)) {
      if (path.has(current)) { parent.delete(current); break }
      path.add(current)
      current = parent.get(current)
    }
    for (const item of path) seen.add(item)
  }
  const children = new Map<string, SessionSummary[]>()
  const roots: SessionSummary[] = []
  for (const row of byId.values()) {
    const p = parent.get(row.id)
    if (!p) roots.push(row)
    else {
      const siblings = children.get(p)
      if (siblings) siblings.push(row)
      else children.set(p, [row])
    }
  }
  const pinned = new Map(pinOrder.map((id, index) => [id, index]))
  for (const siblings of children.values()) {
    siblings.sort((a, b) => (pinned.get(a.id) ?? Infinity) - (pinned.get(b.id) ?? Infinity) || 0)
  }
  return { roots, parent, children }
}

export const flattenSessionTree = (roots: SessionSummary[], children: Map<string, SessionSummary[]>, collapsed: ReadonlySet<string>) => {
  const rows: Row[] = []
  const queue = roots.map(session => ({ session, depth: 0 })).reverse()
  while (queue.length) {
    const item = queue.pop()
    if (!item) break
    const descendants = children.get(item.session.id)
    rows.push({ ...item, hasChildren: !!descendants?.length })
    if (descendants && !collapsed.has(item.session.id)) {
      for (let i = descendants.length - 1; i >= 0; i--) {
        const child = descendants[i]
        if (child) queue.push({ session: child, depth: item.depth + 1 })
      }
    }
  }
  return rows
}
