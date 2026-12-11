import type { Message, Session } from './types.js'

/** 将线性消息列表规范化为单分支，保留消息 ID、内容及时间。 */
export const normalizeSession = (session: Session): Session =>
  session.rootMessageId !== undefined
    ? session
    : {
        ...session,
        rootMessageId: session.messages[0]?.id ?? null,
        messages: session.messages.map((message, index, messages) => ({
          ...message,
          parentId: messages[index - 1]?.id ?? null,
          selectedChildId: messages[index + 1]?.id,
        })),
      }

/** 展示内容与请求上下文共用当前选中的分支路径。 */
export const getVisibleMessages = (session: Session): Message[] => {
  if (session.rootMessageId === undefined) {
    return session.messages
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const path: Message[] = []
  let id = session.rootMessageId
  while (id) {
    const message = byId.get(id)
    if (!message) {
      break
    }
    path.push(message)
    byId.delete(id)
    id = message.selectedChildId ?? null
  }
  return path
}

export type MessageVersions = { ids: string[]; index: number }

/** 一次遍历收集兄弟版本；版本列表未变化时复用旧对象与索引，避免流式正文更新重绘历史消息。 */
export const buildMessageVersions = (
  session: Session,
  previous: ReadonlyMap<string, MessageVersions>
): ReadonlyMap<string, MessageVersions> => {
  const groups = new Map<string | null | undefined, string[]>()
  for (const message of session.messages) {
    const key = session.rootMessageId === undefined ? message.id : message.parentId
    const ids = groups.get(key)
    if (ids) {
      ids.push(message.id)
    } else {
      groups.set(key, [message.id])
    }
  }

  const versions = new Map<string, MessageVersions>()
  let unchanged = previous.size === session.messages.length
  for (const ids of groups.values()) {
    const cachedIds = previous.get(ids[0])?.ids
    const stableIds =
      cachedIds?.length === ids.length && ids.every((id, index) => id === cachedIds[index])
        ? cachedIds
        : ids
    ids.forEach((id, index) => {
      const cached = previous.get(id)
      const version =
        cached?.ids === stableIds && cached.index === index ? cached : { ids: stableIds, index }
      versions.set(id, version)
      if (version !== cached) {
        unchanged = false
      }
    })
  }
  return unchanged ? previous : versions
}

/** 新消息挂在指定父节点下，并选择新分支；原节点与其后续对话保持不变。 */
export const appendBranch = (
  original: Session,
  parentId: string | null,
  messages: Message[]
): Session => {
  const session = normalizeSession(original)
  const first = messages[0]
  if (!first) {
    return session
  }
  return {
    ...session,
    rootMessageId: parentId === null ? first.id : session.rootMessageId,
    messages: [
      ...session.messages.map((message) =>
        message.id === parentId ? { ...message, selectedChildId: first.id } : message
      ),
      ...messages.map((message, index) => ({
        ...message,
        parentId: messages[index - 1]?.id ?? parentId,
        selectedChildId: messages[index + 1]?.id,
      })),
    ],
  }
}

/** 仅允许切换当前路径上某一节点的兄弟版本，恢复该版本已选中的后续分支。 */
export const selectVersion = (original: Session, messageId: string): Session => {
  const session = normalizeSession(original)
  const message = session.messages.find((item) => item.id === messageId)
  if (!message || !getVisibleMessages(session).some((item) => item.parentId === message.parentId)) {
    return original
  }
  return {
    ...session,
    rootMessageId: message.parentId === null ? message.id : session.rootMessageId,
    messages: session.messages.map((item) =>
      item.id === message.parentId ? { ...item, selectedChildId: message.id } : item
    ),
  }
}

/** Resolve even a hidden alternate, without altering the parent's current route. */
export const pathToMessage = (original: Session, messageId: string): Message[] => {
  const session = normalizeSession(original)
  const byId = new Map(session.messages.map(item => [item.id, item]))
  const result: Message[] = []
  let id: string | null | undefined = messageId
  while (id) {
    const item = byId.get(id)
    if (!item) return []
    byId.delete(id)
    result.push(item)
    id = item.parentId
  }
  return result.reverse()
}

export const revealMessage = (original: Session, id: string): Session | undefined => {
  if (getVisibleMessages(original).some(message => message.id === id)) return original
  const path = pathToMessage(original, id)
  if (!path.length) return undefined
  const session = normalizeSession(original)
  const nextById = new Map(path.slice(1).map((message, i) => [path[i].id, message.id]))
  return {
    ...session,
    rootMessageId: path[0].id,
    messages: session.messages.map(item => nextById.has(item.id) ?
      { ...item, selectedChildId:nextById.get(item.id) } : item),
  }
}

/** Find a root and all descendants iteratively; missing links and damaged cycles cannot hang the UI. */
export const sessionFamilyIds = (sessionId: string, summaries: readonly import('./types.js').SessionSummary[]): string[] => {
  const all = new Map(summaries.map(item => [item.id,item]))
  if (!all.has(sessionId)) return []
  let root = sessionId
  const ancestors = new Set<string>([root])
  for (;;) {
    const parent = all.get(root)?.branch?.parentSessionId
    if (!parent || !all.has(parent) || ancestors.has(parent)) break
    ancestors.add(parent)
    root = parent
  }
  const children = new Map<string,string[]>()
  for (const entry of summaries) {
    const parent = entry.branch?.parentSessionId
    if (!parent || !all.has(parent)) continue
    const list = children.get(parent)
    if (list) list.push(entry.id)
    else children.set(parent,[entry.id])
  }
  const seen = new Set<string>()
  const pending = [root]
  const ordered: string[] = []
  for (let offset=0; offset<pending.length; offset++) {
    const id = pending[offset]
    if (seen.has(id)) continue
    seen.add(id)
    ordered.push(id)
    for (const child of children.get(id) ?? []) pending.push(child)
  }
  return ordered
}

/** Exact scope shown in the confirmation. Walk children, not sibling or ancestor chats. */
export const planSessionDeletion = (
  selected: readonly string[],
  summaries: readonly import('./types.js').SessionSummary[],
) => {
  const byId = new Map(summaries.map(item => [item.id, item]))
  const roots = [...new Set(selected)].filter(id => byId.has(id))
  const children = new Map<string, string[]>()
  for (const item of summaries) {
    const parentId = item.branch?.parentSessionId
    if (parentId && parentId !== item.id) {
      const list = children.get(parentId)
      if (list) list.push(item.id)
      else children.set(parentId, [item.id])
    }
  }
  const ids = new Set(roots)
  const queue = [...ids]
  for (let i = 0; i < queue.length; i++) {
    for (const id of children.get(queue[i]) ?? []) {
      if (!ids.has(id)) { ids.add(id); queue.push(id) }
    }
  }
  return {
    roots,
    ids: queue,
    cascades: roots.some(id => children.has(id)),
    branch: roots.length === 1 && Boolean(byId.get(roots[0])?.branch),
    title: roots.length === 1 ? byId.get(roots[0])?.title : undefined,
  }
}

export type SessionDeletionPlan = ReturnType<typeof planSessionDeletion>
