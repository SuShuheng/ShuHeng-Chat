import { diagnosticFeature } from '../diagnosticActions.js'
import { create } from 'zustand'
import { isNative, sendNativeMessage, useNativeProvider } from '../api/nativeBridge.js'

export type ConnectionKind = 'official' | 'magpie' | 'custom'
export type Connection = {
  id: string
  kind: ConnectionKind
  label: string
  base: string
  format: 'messages' | 'completions' | 'responses'
  hasKey: boolean
}
export type ModelBinding = {
  connectionId: string
  modelId: string
  label?: string
  providerLabel?: string
  contextLimit?: number
}
const thinkingEfforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export const effortChoices = ['off', ...thinkingEfforts] as const
export type Effort = typeof effortChoices[number]
export type OffWireEffort = 'off' | 'none' | 'disabled'
export type CatalogModel = { id: string; label?: string; efforts?: string[]; canDisableThinking?: boolean; offWireEffort?: OffWireEffort; thinkingAdaptive?: boolean; contextLimit?: number; supportsVision?: boolean }
export type ModelConfig = ModelBinding & Pick<Connection, 'kind' | 'format' | 'hasKey' | 'base'> & {
  ordinaryEffort?: Effort; deepEffort?: Effort; canDisableThinking?: boolean;
  offWireEffort?: OffWireEffort; ordinaryEffortInvalid?: boolean; deepEffortInvalid?: boolean; thinkingAdaptive?: boolean; supportsVision?: boolean;
}
export type ModelCapabilitiesOverride = { supportsVision?: boolean; efforts?: Effort[]; canDisableThinking?: boolean; contextLimit?: number }
export const MAX_CONTEXT_LIMIT = 100_000_000

type Preferences = {
  directory: Record<string, CatalogModel[]>
  manual: Record<string, CatalogModel[]>
  known: Record<string, Record<string, CatalogModel>>
  favorites: ModelBinding[]
  defaultRef?: ModelBinding
  titleRef?: ModelBinding
  efforts: Record<string, { ordinary?: Effort; deep?: Effort }>
  overrides: Record<string, ModelCapabilitiesOverride>
}
type State = Preferences & {
  ready: boolean
  attempted: boolean
  connections: Connection[]
  legacy?: ModelBinding
}
const key = 'chat-demo:model-catalog-v1'
const empty: Preferences = { directory: {}, manual: {}, known: {}, favorites: [], efforts: {}, overrides: {} }
const load = (): Preferences => {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Preferences> | null
    return saved && Array.isArray(saved.favorites) && saved.directory && saved.manual && saved.efforts
      ? { ...empty, ...saved } : empty
  } catch { return empty }
}
export const useModelCatalog = create<State>(() => ({ ...load(), ready: false, attempted: false, connections: [] }))
const persist = (prefs: Partial<Preferences>) => {
  useModelCatalog.setState(prefs)
  const { directory, manual, known, favorites, defaultRef, titleRef, efforts, overrides } = useModelCatalog.getState()
  try { localStorage.setItem(key, JSON.stringify({ directory, manual, known, favorites, defaultRef, titleRef, efforts, overrides })) } catch { /* in-memory settings still apply */ }
}
export const bindingKey = (binding: ModelBinding) => JSON.stringify([binding.connectionId, binding.modelId])
export const sameBinding = (a?: ModelBinding, b?: ModelBinding) => !!a && !!b && bindingKey(a) === bindingKey(b)
const official: CatalogModel[] = [
  { id: 'deepseek-flash', label: 'DeepSeek Flash', efforts: ['low', 'high', 'max'], canDisableThinking: true, contextLimit: 1048576, supportsVision: true },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', efforts: ['low', 'high', 'max'], canDisableThinking: true, contextLimit: 1048576, supportsVision: false },
]
export const listConnectionModels = (state: State, id: string) => {
  const models = new Map<string, CatalogModel>()
  for (const model of id === 'deepseek' ? official : []) models.set(model.id, model)
  for (const model of state.manual[id] ?? []) models.set(model.id, model)
  for (const model of state.directory[id] ?? []) models.set(model.id, { ...models.get(model.id), ...model })
  return [...models.values()]
}
export const getProviderCatalogModel = (state: State, binding: ModelBinding) =>
  listConnectionModels(state, binding.connectionId).find(it => it.id === binding.modelId) ??
  Object.values(state.known[binding.connectionId] ?? {}).find(it => it.id === binding.modelId)

export const getCatalogModel = (state: State, binding: ModelBinding): CatalogModel | undefined => {
  const model = getProviderCatalogModel(state, binding)
  const override = state.overrides[bindingKey(binding)]
  return override ? { ...(model ?? { id: binding.modelId, label: binding.label }), ...override } : model
}
export const availableEfforts = (model?: CatalogModel) => {
  return model?.efforts === undefined ? thinkingEfforts : thinkingEfforts.filter(option => model.efforts?.includes(option))
}
export const setModelCapabilities = (binding: ModelBinding, draft: ModelCapabilitiesOverride) => {
  diagnosticFeature('modelSettings','started')
  const state = useModelCatalog.getState()
  if (!state.connections.some(connection => connection.id === binding.connectionId)) return false
  if (draft.contextLimit !== undefined &&
      (!Number.isSafeInteger(draft.contextLimit) || draft.contextLimit < 1 || draft.contextLimit > MAX_CONTEXT_LIMIT)) return false
  const override: ModelCapabilitiesOverride = {
    ...(typeof draft.supportsVision === 'boolean' ? { supportsVision: draft.supportsVision } : {}),
    ...(Array.isArray(draft.efforts) ? { efforts: effortChoices.filter(e => draft.efforts?.includes(e)) } : {}),
    ...(typeof draft.canDisableThinking === 'boolean' && Array.isArray(draft.efforts) ? { canDisableThinking: draft.canDisableThinking } : {}),
    ...(draft.contextLimit !== undefined ? { contextLimit: draft.contextLimit } : {}),
  }
  const overrides = { ...state.overrides }
  const id = bindingKey(binding)
  if (Object.keys(override).length) overrides[id] = override
  else delete overrides[id]
  persist({ overrides })
  return true
}
export const getModelConfig = (binding: ModelBinding): ModelConfig | undefined => {
  const state = useModelCatalog.getState()
  const connection = state.connections.find(item => item.id === binding.connectionId)
  if (!connection) return undefined
  const model = getCatalogModel(state, binding)
  const available = availableEfforts(model)
  const prefs = state.efforts[bindingKey(binding)]
  const ordinary = prefs?.ordinary ?? (model?.canDisableThinking ? 'off' : model?.efforts?.length ? available[0] : undefined)
  const deep = prefs?.deep ?? (available.includes('high') ? 'high' : available.at(-1))
  return {
    ...binding, label: model?.label ?? binding.label ?? binding.modelId,
    providerLabel: connection.label, contextLimit: model?.contextLimit ?? binding.contextLimit,
    kind: connection.kind, format: connection.format, hasKey: connection.hasKey, base: connection.base,
    ordinaryEffort: ordinary, deepEffort: deep, canDisableThinking: model?.canDisableThinking,
    offWireEffort: model?.offWireEffort, thinkingAdaptive: model?.thinkingAdaptive, supportsVision: model?.supportsVision,
    ordinaryEffortInvalid: ordinary === 'off' ? !model?.canDisableThinking :
      ordinary !== undefined && !available.includes(ordinary),
    deepEffortInvalid: (available.length === 0 && model?.efforts?.includes('off')) || deep === 'off' || (deep !== undefined && !available.includes(deep)),
  }
}
export const getDefaultBinding = (): ModelBinding | undefined => {
  const state = useModelCatalog.getState()
  const binding = state.defaultRef ?? state.legacy
  if (!binding) return undefined
  const config = getModelConfig(binding)
  if (!config) return binding
  return { connectionId: binding.connectionId, modelId: binding.modelId, label: config.label,
    providerLabel: config.providerLabel, contextLimit: config.contextLimit }
}
const isConnection = (value: unknown): value is Connection => {
  if (!value || typeof value !== 'object') return false
  const c = value as Partial<Connection>
  return typeof c.id === 'string' && c.id.length <= 128 && typeof c.label === 'string' &&
    typeof c.base === 'string' && typeof c.hasKey === 'boolean' &&
    (c.kind === 'official' || c.kind === 'magpie' || c.kind === 'custom') &&
    (c.format === 'messages' || c.format === 'completions' || c.format === 'responses')
}
const normalizeModel = (value: unknown): CatalogModel | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Partial<CatalogModel>
  if (!v.id || typeof v.id !== 'string' || v.id.length > 256 || /[\r\n]/.test(v.id)) return undefined
  const label = typeof v.label === 'string' ? v.label.slice(0,128) : undefined
  const values = Array.isArray(v.efforts) ? v.efforts.filter(e => typeof e === 'string').map(e => e.trim().toLowerCase()) : []
  const isOffValue = (e: unknown): e is OffWireEffort => e === 'off' || e === 'none' || e === 'disabled'
  const offWireEffort = isOffValue(v.offWireEffort) ? v.offWireEffort : values.find(isOffValue)
  const efforts = effortChoices.filter(e => values.includes(e) || (e === 'off' && offWireEffort !== undefined))
  const contextLimit = Number.isSafeInteger(v.contextLimit) && (v.contextLimit ?? 0) > 0 ? v.contextLimit : undefined
  return { id: v.id, ...(label ? { label } : {}), ...(efforts.length ? { efforts } : {}),
    ...(offWireEffort ? { offWireEffort } : {}),
    ...(typeof v.canDisableThinking === 'boolean' ? { canDisableThinking: v.canDisableThinking } : offWireEffort ? {canDisableThinking:true} : {}),
    ...(typeof v.supportsVision === 'boolean' ? { supportsVision: v.supportsVision } : {}),
    ...(typeof v.thinkingAdaptive === 'boolean' ? { thinkingAdaptive: v.thinkingAdaptive } : {}),
    ...(contextLimit ? { contextLimit } : {}) }
}
let pending: Promise<void> | undefined
export const startModelCatalog = (force = false) => {
  if (!isNative || (!force && useModelCatalog.getState().ready)) return Promise.resolve()
  if (pending) return pending
  pending = (async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const current = await sendNativeMessage({ op: 'modelConnections' }) as { connections?: unknown; legacy?: ModelBinding } | null
        if (!Array.isArray(current?.connections) || !current.connections.every(isConnection)) break
        const connections = current.connections
        if (!connections.some(item => item.id === 'deepseek' && item.kind === 'official')) break
        const legacy = current.legacy && connections.some(item => item.id === current.legacy?.connectionId) &&
          typeof current.legacy.modelId === 'string' && current.legacy.modelId.length <= 256
          ? current.legacy : { connectionId: 'deepseek', modelId: 'deepseek-flash' }
        useModelCatalog.setState({ ready: true, attempted: true, connections, legacy })
        return
      } catch { if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 140 * (attempt + 1))) }
    }
    useModelCatalog.setState({ attempted: true })
  })().finally(() => { pending = undefined })
  return pending
}
if (isNative) {
  useNativeProvider.subscribe((value, previous) => {
    if (value.status && (!previous.status || value.status.officialKeyReady !== previous.status.officialKeyReady))
      void startModelCatalog(true)
  })
}
export const favoriteModel = (binding: ModelBinding, favorite: boolean) => {
  if (!favorite && sameBinding(binding, getDefaultBinding())) return false
  const { favorites, titleRef } = useModelCatalog.getState()
  const old = favorites.filter(item => !sameBinding(item, binding))
  persist({ favorites: favorite ? [...old, binding] : old,
    ...(!favorite && sameBinding(titleRef, binding) && {titleRef:undefined}) })
  return true
}
export const setTitleBinding = (binding?: ModelBinding) => {
  const state = useModelCatalog.getState()
  if (binding && (!state.favorites.some(it => sameBinding(it, binding)) ||
    !state.connections.some(it => it.id === binding.connectionId))) return
  persist({titleRef:binding})
}

export const fastestTitleEffort = (binding: ModelBinding): Effort | undefined => {
  const model = getCatalogModel(useModelCatalog.getState(), binding)
  // Don't guess which reasoning values a model accepts when its capability is unknown.
  if (model?.canDisableThinking) return 'off'
  return model?.efforts === undefined ? undefined : availableEfforts(model)[0]
}

export const setDefaultBinding = (binding: ModelBinding) => {
  diagnosticFeature('modelSettings','started')
  const state = useModelCatalog.getState()
  if (state.favorites.some(it => sameBinding(it, binding)) && state.connections.some(it => it.id === binding.connectionId)) {
    persist({ defaultRef: binding })
  }
}
export const setModelEffort = (binding: ModelBinding, mode: 'ordinary' | 'deep', effort: Effort) => {
  diagnosticFeature('modelSettings','started')
  const state = useModelCatalog.getState()
  const model = getCatalogModel(state, binding)
  if (effort === 'off' ? mode !== 'ordinary' || !model?.canDisableThinking : !availableEfforts(model).includes(effort)) return
  const id = bindingKey(binding)
  persist({ efforts: { ...state.efforts, [id]: { ...state.efforts[id], [mode]: effort } } })
}
export const addManualModel = (id: string, modelId: string) => {
  const model = normalizeModel({ id: modelId.trim() })
  const state = useModelCatalog.getState()
  if (!model || !state.connections.some(item => item.id === id)) return false
  const known = listConnectionModels(state, id).some(item => item.id === model.id)
  if (!known) persist({ manual: { ...state.manual, [id]: [...(state.manual[id] ?? []), model] } })
  return true
}
type Save = Omit<Connection, 'hasKey' | 'id'> & { id?: string; secret: string }
export const acceptModelConnection = (updated: unknown): Connection => {
  if (!isConnection(updated)) throw new Error('invalid-connection')
  useModelCatalog.setState(state => ({ connections: [
    ...state.connections.filter(item => item.id !== updated.id), updated,
  ] }))
  return updated
}
export const saveModelConnection = async (input: Save) =>
  acceptModelConnection(await sendNativeMessage({ ...input, op: 'modelConnectionSave' }))
export const syncConnection = async (id: string) => {
  const response = await sendNativeMessage({ op: 'modelConnectionCatalog', id }) as { models?: unknown[] } | null
  if (!Array.isArray(response?.models)) throw new Error('model-list-unavailable')
  const unique = new Map<string, CatalogModel>()
  for (const entry of response.models.slice(0,4000)) {
    const model = normalizeModel(entry)
    if (model && !unique.has(model.id)) unique.set(model.id, model)
  }
  const models = [...unique.values()]
  const state = useModelCatalog.getState()
  // Refresh metadata without removing manually selected favorites. A provider
  // might omit a favorite from a newly paginated or partial directory.
  persist({ directory: { ...state.directory, [id]: models }, known: { ...state.known, [id]: {
    ...state.known[id], ...Object.fromEntries(models.map(model => [model.id, model])),
  } } })
  return models
}
export const probeModel = async (id: string, modelId: string) => {
  const response = await sendNativeMessage({ op: 'modelConnectionProbe', id, modelId }) as { verified?: boolean } | null
  if (response?.verified !== true) throw new Error('model-probe-failed')
}
