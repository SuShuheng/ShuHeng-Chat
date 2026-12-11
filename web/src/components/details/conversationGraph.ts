import { titleText } from '../../services/chat/turnTitleText.js'
import { getVisibleMessages, normalizeSession } from '../../services/chat/branches.js'
import type { Message, Session, UserMessage } from '../../services/chat/types.js'
import type { DetailsLabels } from './detailsLabels.js'

export type GraphNode = {
  key: string
  owner: Session
  /** Branch/jump target: the answer when it exists, otherwise its question. */
  message?: Message
  prompt?: UserMessage
  parent?: string
  kind: 'session' | 'round'
  branchStart?: boolean
  current?: boolean
}

const safeText = (value: string) => value.replace(/\s+/g, ' ').trim()
const snippet = (text: string, length: number) => {
  const points = Array.from(safeText(text))
  return points.length > length ? points.slice(0, length).join('') + '…' : points.join('')
}
export const nodePrimaryText = (node: GraphNode, labels: DetailsLabels, short = true) =>
  node.kind === 'session'
    ? snippet(node.owner.title || labels.unnamed, short ? 16 : 110)
    : titleText(node.prompt?.turnTitle || '') || titleText(node.prompt?.content || '') || labels.input
export const nodeLabel = (node: GraphNode, labels: DetailsLabels) =>
  nodePrimaryText(node, labels, false)

// The storage tree has no depth cap. Only exceptionally large SVG layouts switch
// to an overview, protecting mobile WebKit from laying out thousands of SVG nodes.
const MAX_DRAW_NODES = 1_200

export const buildConversationGraph = (family: readonly Session[], currentId: string) => {
  const sessions = family.map(normalizeSession)
  const byId = new Map(sessions.map(session => [session.id, session]))
  const nodes: GraphNode[] = []
  const ownedNodes = new Map<string, GraphNode[]>()
  const messageNodes = new Map<string, Map<string, GraphNode>>()
  const active = byId.get(currentId)
  const leaf = active ? getVisibleMessages(active).at(-1) : undefined

  for (const owner of sessions) {
    const allById = new Map(owner.messages.map(message => [message.id, message]))
    // A deleted parent promotes this branch to a root; show the preserved prefix.
    const inherited = owner.branch && byId.has(owner.branch.parentSessionId)
      ? Math.max(0, Math.min(owner.messages.length, owner.branch.inheritedCount ?? 0)) : 0
    const own = owner.messages.slice(inherited)
    const visible = new Set(getVisibleMessages(owner).map(message => message.id))
    const answered = new Set(own.flatMap(message =>
      message.role === 'assistant' && message.parentId && allById.get(message.parentId)?.role === 'user'
        ? [message.parentId] : []))
    const owned: GraphNode[] = []
    const mapped = new Map<string, GraphNode>()
    ownedNodes.set(owner.id, owned)
    messageNodes.set(owner.id, mapped)

    for (const message of own) {
      // Group an exchange into a single node, including an answer in progress.
      // Re-generated answers form sibling variants of the same exchange.
      if (message.role === 'user' && answered.has(message.id)) continue
      const question = message.role === 'user' ? message : message.parentId ? allById.get(message.parentId) : undefined
      const prompt = question?.role === 'user' ? question : undefined
      const node: GraphNode = {
        key:'n' + nodes.length, owner, message, prompt, kind:'round',
        branchStart: Boolean(owner.branch && owned.length === 0),
        current: owner.id === currentId && message.id === leaf?.id,
      }
      nodes.push(node)
      owned.push(node)
      mapped.set(message.id, node)
      if (prompt && (!mapped.has(prompt.id) || visible.has(message.id))) mapped.set(prompt.id,node)
    }
    if (!owned.length) {
      const placeholder: GraphNode = {
        key:'n' + nodes.length, owner, kind:'session', branchStart:Boolean(owner.branch), current:owner.id === currentId,
      }
      nodes.push(placeholder)
      owned.push(placeholder)
    }
  }

  const findAnchor = (sessionId: string | undefined, messageId: string | undefined) => {
    const visited = new Set<string>()
    let id = sessionId
    while (id && !visited.has(id)) {
      visited.add(id)
      const node = messageId ? messageNodes.get(id)?.get(messageId) : undefined
      if (node) return node
      id = byId.get(id)?.branch?.parentSessionId
    }
    return undefined
  }

  for (const node of nodes) {
    const previousId = node.prompt?.parentId ?? (node.prompt ? undefined : node.message?.parentId)
    const previous = previousId ? messageNodes.get(node.owner.id)?.get(previousId) : undefined
    if (previous && previous.key !== node.key) {
      node.parent = previous.key
      continue
    }
    const branch = node.owner.branch
    if (branch && branch.parentSessionId !== node.owner.id) {
      const anchor = findAnchor(branch.parentSessionId, branch.fromMessageId)
        ?? ownedNodes.get(branch.parentSessionId)?.at(-1)
      if (anchor?.key !== node.key) node.parent = anchor?.key
    }
  }

  const fallbackOnly = nodes.length > MAX_DRAW_NODES
  // Mermaid only sees app-defined symbols and text-size placeholders. Chat text is
  // installed into the resulting SVG as text nodes, never parsed as Mermaid/HTML.
  const code = nodes.length && !fallbackOnly ? [
    'flowchart TD',
    ...nodes.map(node => node.key + '("MMMMMMMMMMMMMM")'),
    ...nodes.filter(node => node.parent && node.parent !== node.key).map(node => node.parent + ' --> ' + node.key),
  ].join('\n') : ''

  return {
    code, nodes, drawNodes:nodes, leaf, active: ownedNodes.get(currentId)?.[0],
    fallbackOnly,
  }
}

/** A linear-time layout for exceptionally large graphs, or if Mermaid cannot render.
 *  This only emits program-owned SVG geometry; the same viewport installs labels as text.
 */
export const renderRoundGraphFallback = (nodes: readonly GraphNode[]): string => {
  if (!nodes.length) return ''
  const keys = new Map(nodes.filter(node => /^n[0-9]+$/.test(node.key)).map(node => [node.key,node]))
  const rootCandidates: string[] = []
  const requestChildren = new Map<string,string[]>()
  for (const node of keys.values()) {
    const parent = node.parent
    if (!parent || parent === node.key || !keys.has(parent)) { rootCandidates.push(node.key); continue }
    const children = requestChildren.get(parent)
    if (children) children.push(node.key)
    else requestChildren.set(parent,[node.key])
  }

  // Imported malformed loops cannot break the renderer. Cut the cycle while building the forest.
  const order: string[] = []
  const roots: string[] = []
  const used = new Set<string>()
  const children = new Map<string,string[]>()
  const parentOf = new Map<string,string>()
  const rank = new Map<string,number>()
  for (const candidate of [...rootCandidates, ...keys.keys()]) {
    if (used.has(candidate)) continue
    roots.push(candidate)
    used.add(candidate)
    rank.set(candidate,0)
    const begin = order.length
    order.push(candidate)
    for (let i=begin; i<order.length; i++) {
      const item = order[i]
      for (const child of requestChildren.get(item) ?? []) {
        if (used.has(child)) continue
        used.add(child)
        const list = children.get(item)
        if (list) list.push(child)
        else children.set(item,[child])
        parentOf.set(child,item)
        rank.set(child,(rank.get(item) ?? 0)+1)
        order.push(child)
      }
    }
  }
  const span = new Map<string,number>()
  for (let i=order.length-1; i>=0; i--) {
    const k = order[i]
    span.set(k, Math.max(1,(children.get(k) ?? []).reduce((width, child) => width+(span.get(child)??1),0)))
  }

  const width=218, height=52, stepX=width+26, stepY=height+46, margin=18
  const positions = new Map<string,{x:number;y:number}>()
  const start = new Map<string,number>()
  let columns=0, maxRank=0
  for (const root of roots) {
    start.set(root,columns)
    columns += span.get(root) ?? 1
  }
  for (const k of order) {
    const level=rank.get(k) ?? 0
    const slot=start.get(k) ?? 0
    const slots=span.get(k) ?? 1
    maxRank=Math.max(maxRank,level)
    positions.set(k,{x:margin+(slot+slots/2)*stepX-width/2, y:margin+level*stepY})
    let childStart=slot
    for (const child of children.get(k) ?? []) {
      start.set(child,childStart)
      childStart+=span.get(child) ?? 1
    }
  }

  const edges: string[] = [], boxes: string[] = []
  for (const k of order) {
    const {x,y} = positions.get(k)!
    const parent = positions.get(parentOf.get(k) ?? '')
    if (parent) {
      const x1=parent.x+width/2, y1=parent.y+height, x2=x+width/2, centerY=(y1+y)/2
      edges.push('<path class="flowchart-link" fill="none" stroke="#91a2be" stroke-width="1.75" d="M'+x1+' '+y1+' C'+x1+' '+centerY+','+x2+' '+centerY+','+x2+' '+y+'" />')
    }
    boxes.push('<g id="flowchart-'+k+'-0" class="node" transform="translate('+x+','+y+')">'+
      '<rect width="'+width+'" height="'+height+'" rx="14" fill="#f9fbff" stroke="#c4d2e9" />'+
      '<foreignObject x="12" y="12" width="'+(width-24)+'" height="'+(height-24)+'">'+
      '<div xmlns="http://www.w3.org/1999/xhtml" class="nodeLabel"></div></foreignObject></g>')
  }
  const viewWidth=Math.max(width+margin*2, columns*stepX+margin*2)
  const viewHeight=maxRank*stepY+height+margin*2
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+viewWidth+' '+viewHeight+'"><g class="edgePaths">'+
    edges.join('')+'</g><g class="nodes">'+boxes.join('')+'</g></svg>'
}
