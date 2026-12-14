import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {JournalChange} from './sync/journalMerge.js'
import type {PreparedJournalChange} from './sync/journalExchange.js'
import { createId } from '../../utils/id.js'
import { toSessionSummary, type Session, type SessionSummary } from './types.js'

/** IndexedDB 存储结构版本；新增或调整存储、索引时递增。 */
const DB_VERSION = 12

/** 文件原件按附件的本地 id 存储，所有引用同一 id 的消息共用一份；用于缩略图、打开查看，以及没有 serverId 时补传。 */
export type StoredFile = {
  id: string
  blob: Blob
}

/** 文件引用留在摘要中，删除会话时通过索引判断原件是否仍被引用。 */
type StoredSessionSummary = SessionSummary & { fileIds: string[] }

export type SyncMark = {id:string; stamp:string; deleted:boolean}
export type SyncBase = {key:string; scope:string; id:string; stamp?:string; remote?:string; staged?:{stamp?:string;ref:string}}
export type SyncAsset = {parts:string[]; size:number; type:string}
type SyncFile = {id:string; scope:string; asset:SyncAsset}
type JournalRow={scope:string;change:JournalChange}
type OutboxRow={scope:string;id:string;stamp?:string;event:PreparedJournalChange}
interface JournalDB extends DBSchema {
  journalEvents:{key:[string,string];value:JournalRow;indexes:{scope:string}}
  journalOutbox:{key:[string,string];value:OutboxRow;indexes:{scope:string}}
}
interface ChatDB extends DBSchema {
  syncMarks: {key:string; value:SyncMark}
  syncBases: {key:string; value:SyncBase; indexes:{scope:string}}
  syncFiles: {key:string; value:SyncFile}

  /** 当前使用的会话，界面读写都在这里 */
  sessions: { key: string; value: Session }
  sessionSummaries: {
    key: string
    value: StoredSessionSummary
    indexes: { fileIds: string }
  }
  /** 当前使用的文件原件 */
  files: { key: string; value: StoredFile }
  /**
   * 历史导入的暂存：导入过程中会话与原件只写入这两个存储，`sessions` / `files` 保持不变；
   * 全部校验通过后在一个事务中替换正式数据并清空暂存，失败时只清空暂存。
   */
  sessionsStaging: { key: string; value: Session }
  filesStaging: { key: string; value: StoredFile }
}

let dbPromise: Promise<IDBPDatabase<ChatDB>> | null = null

const storedSummary = (session: Session): StoredSessionSummary => ({
  ...toSessionSummary(session),
  fileIds: [
    ...new Set(
      session.messages.flatMap((message) =>
        message.role === 'user' ? message.files.map((file) => file.id) : []
      )
    ),
  ],
})

const abortTransaction = (tx: { abort(): void }) => {
  try {
    tx.abort()
  } catch {
    // 事务已因请求失败中止。
  }
}

// 每个操作拿到连接后立即创建事务；IndexedDB 按创建顺序执行范围重叠的事务，读取总能看到之前发起的写入。
const getDB = () =>
  (dbPromise ??= openDB<ChatDB>('chat-demo', DB_VERSION, {
    upgrade(db, _oldVersion, _newVersion, tx) {
      // 初始化当前格式需要的存储与索引，不迁移旧消息。
      for (const name of ['sessions', 'files', 'sessionsStaging', 'filesStaging'] as const) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' })
        }
      }
      for(const name of ['syncMarks','syncFiles'] as const)
        if(!db.objectStoreNames.contains(name)) db.createObjectStore(name,{keyPath:'id'})
      if(!db.objectStoreNames.contains('syncBases'))
        db.createObjectStore('syncBases',{keyPath:'key'}).createIndex('scope','scope')
      const summaries = db.objectStoreNames.contains('sessionSummaries')
        ? tx.objectStore('sessionSummaries')
        : db.createObjectStore('sessionSummaries', { keyPath: 'id' })
      if (!summaries.indexNames.contains('fileIds')) {
        summaries.createIndex('fileIds', 'fileIds', { multiEntry: true })
      }
    },
  }).catch((error: unknown) => {
    // 打开失败后允许界面重试，避免一直复用已拒绝的 Promise。
    dbPromise = null
    throw error
  }))

export const loadSessionSummaries = async (): Promise<SessionSummary[]> =>
  (await (await getDB()).getAll('sessionSummaries')).map(toSessionSummary)

export const loadSession = async (id: string): Promise<Session | undefined> =>
  (await getDB()).get('sessions', id)

// Early Agent previews omitted mode from the list index. Repair just the opened
// entry against current data, without rewriting messages or flagging a sync.
export const repairSummaryMode = async (id: string) => {
  const tx = (await getDB()).transaction(['sessions','sessionSummaries'], 'readwrite')
  const summaries = tx.objectStore('sessionSummaries')
  const [session, row] = await Promise.all([tx.objectStore('sessions').get(id), summaries.get(id)])
  if (session && row && row.agentMode !== session.agentMode) {
    if (session.agentMode === true) row.agentMode = true
    else delete row.agentMode
    await summaries.put(row)
  }
  await tx.done
}

export const saveSession = async (session: Session, files: StoredFile[] = []): Promise<void> => {
  const summary = storedSummary(session)
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'files', 'syncMarks'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const file of files) {
          await tx.objectStore('files').put(file)
        }
        await tx.objectStore('sessions').put(session)
        await tx.objectStore('syncMarks').put({id:session.id,stamp:createId(),deleted:false})
        await tx.objectStore('sessionSummaries').put(summary)
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 未打开的会话也可重命名，只读取该会话，原子更新详情和列表。 */
export const renameSession = async (id: string, title: string): Promise<void> => {
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'syncMarks'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        const sessions = tx.objectStore('sessions')
        const session = await sessions.get(id)
        if (session) {
          session.title = title
          session.titleManuallySet = true
          await sessions.put(session)
          await tx.objectStore('syncMarks').put({id,stamp:createId(),deleted:false})
          await tx.objectStore('sessionSummaries').put(storedSummary(session))
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** Atomically delete the confirmed conversations and only their unshared local files. */
export const deleteSessions = async (ids: ReadonlySet<string>): Promise<boolean> => {
  const tx = (await getDB()).transaction(['sessions', 'sessionSummaries', 'files', 'syncMarks'], 'readwrite')
  const [deleted] = await Promise.all([
    (async () => {
      try {
        const summaries = tx.objectStore('sessionSummaries')
        const rows = await summaries.getAll()
        // A newer child from another app window must not be orphaned or deleted
        // without appearing in the confirmed scope.
        if (rows.some(row => !ids.has(row.id) && row.branch && ids.has(row.branch.parentSessionId))) {
          return false
        }
        const files = new Set<string>()
        for (const row of rows) {
          if (ids.has(row.id)) row.fileIds.forEach(id => files.add(id))
        }
        for (const id of ids) {
          await tx.objectStore('sessions').delete(id)
          await tx.objectStore('syncMarks').put({id,stamp:createId(),deleted:true})
          await summaries.delete(id)
        }
        for (const id of files) {
          if ((await summaries.index('fileIds').count(id)) === 0) {
            await tx.objectStore('files').delete(id)
          }
        }
        return true
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  return deleted
}

const putFiles = async (store: 'files' | 'filesStaging', files: StoredFile[]) => {
  if (!files.length) {
    return
  }
  const tx = (await getDB()).transaction(store, 'readwrite')
  await Promise.all([...files.map((file) => tx.store.put(file)), tx.done])
}

export const saveFiles = (files: StoredFile[]): Promise<void> => putFiles('files', files)

let remoteFileLoader: ((scope:string,asset:SyncAsset)=>Promise<Blob>)|undefined
export const setSyncFileLoader = (loader: typeof remoteFileLoader) => {remoteFileLoader=loader}
export const loadLocalFile = async (id:string):Promise<Blob|undefined> =>
  (await (await getDB()).get('files', id))?.blob
export const loadFile = async (id:string):Promise<Blob|undefined> => {
  const local=await loadLocalFile(id)
  if(local||!remoteFileLoader) return local
  const remote=await (await getDB()).get('syncFiles',id)
  if(!remote) return undefined
  try {
    const blob=await remoteFileLoader(remote.scope,remote.asset)
    await saveFiles([{id,blob}])
    return blob
  } catch {return undefined}
}
export const lookupSyncFile = async (id:string) => (await getDB()).get('syncFiles',id)
export const readSyncIndex = async (scope:string) => {
  const tx=(await getDB()).transaction(['sessionSummaries','syncMarks','syncBases'],'readonly')
  const [summaries,marks,bases]=await Promise.all([tx.objectStore('sessionSummaries').getAll(),
    tx.objectStore('syncMarks').getAll(),tx.objectStore('syncBases').index('scope').getAll(scope),tx.done])
  return {summaries,marks,bases}
}

/** One atomic compare-and-apply: a local write during transfer always wins the
 * race against disk application and will be reconciled on the next pass. */
export const applySyncRecord = async (scope:string,id:string,expected:string|undefined,remote:string, change?:{
  session?:Session; deleted?:boolean; fork?:Session; files?:Record<string,SyncAsset>; retainDirty?:boolean
},eligible:()=>boolean=()=>true):Promise<boolean> => {
  const tx=(await getDB()).transaction(['sessions','sessionSummaries','syncMarks','syncBases','syncFiles'],'readwrite')
  try {
    const marks=tx.objectStore('syncMarks')
    const sessions=tx.objectStore('sessions')
    const summaries=tx.objectStore('sessionSummaries')
    if((await marks.get(id))?.stamp!==expected||!eligible()) { await tx.done;return false }
    let stamp=expected
    if(change?.session||change?.deleted) {
      stamp=createId()
      await marks.put({id,stamp,deleted:change.deleted===true})
      if(change.session) {
        // Receiving a new conversation imports its mode. Updating an existing
        // one (including via a legacy peer) must not silently flip its mode.
        const existing=await sessions.get(id)
        const incoming={...change.session}
        if(existing){
          if(existing.agentMode===true)incoming.agentMode=true
          else delete incoming.agentMode
        }
        await sessions.put(incoming)
        await summaries.put(storedSummary(incoming))
      }else{
        await sessions.delete(id)
        await summaries.delete(id)
      }
    }
    if(change?.fork) {
      await sessions.add(change.fork)
      await summaries.add(storedSummary(change.fork))
      await marks.add({id:change.fork.id,stamp:createId(),deleted:false})
    }
    for(const [fileId,asset] of Object.entries(change?.files??{}))
      await tx.objectStore('syncFiles').put({id:fileId,scope,asset})
    await tx.objectStore('syncBases').put({key:scope+'|'+id,scope,id,stamp:change?.retainDirty?'dirty':stamp,remote})
    await tx.done
    return true
  } catch(error) {
    abortTransaction(tx)
    await tx.done.catch(()=>{})
    throw error
  }
}

/** 清空导入暂存：开始导入前清除上次中断（如关闭页面）遗留的数据，导入失败后清除本次写入。 */
export const clearStaging = async (): Promise<void> => {
  const tx = (await getDB()).transaction(['sessionsStaging', 'filesStaging'], 'readwrite')
  await Promise.all([
    tx.objectStore('sessionsStaging').clear(),
    tx.objectStore('filesStaging').clear(),
    tx.done,
  ])
}

export const addStagingSessions = async (sessions: Session[]): Promise<void> => {
  if (!sessions.length) {
    return
  }
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([...sessions.map((session) => tx.store.add(session)), tx.done])
}

export const saveStagingFiles = (files: StoredFile[]): Promise<void> =>
  putFiles('filesStaging', files)

/** 回填 MIME，保留归档中的 isImage 标识。 */
export const updateStagingFileTypes = async (
  types: ReadonlyMap<string, string>,
  sessionIds: ReadonlySet<string>
): Promise<void> => {
  if (sessionIds.size === 0) {
    return
  }
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([
    (async () => {
      try {
        for (const id of sessionIds) {
          const session = await tx.store.get(id)
          if (!session) {
            continue
          }
          let changed = false
          for (const message of session.messages) {
            if (message.role !== 'user') {
              continue
            }
            for (const file of message.files) {
              const type = types.get(file.id) ?? ''
              if (file.mimeType !== type) {
                file.mimeType = type
                changed = true
              }
            }
          }
          if (changed) {
            await tx.store.put(session)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/**
 * 导入完成后用暂存替换正式数据：同一事务中替换会话、摘要和原件，并清空暂存。
 * 逐条游标复制，同一时间只读取一条记录；事务失败时整体回滚，正式数据不变。
 */
export const commitStaging = async (): Promise<SessionSummary[]> => {
  const summaries: SessionSummary[] = []
  const tx = (await getDB()).transaction(
    ['sessions', 'sessionSummaries', 'files', 'sessionsStaging', 'filesStaging', 'syncMarks'],
    'readwrite'
  )
  const move = async (from: 'sessionsStaging' | 'filesStaging', to: 'sessions' | 'files') => {
    try {
      const target = tx.objectStore(to)
      if(to==='sessions') for(const id of await tx.objectStore('sessions').getAllKeys())
        await tx.objectStore('syncMarks').put({id,stamp:createId(),deleted:true})
      await target.clear()
      if (to === 'sessions') {
        await tx.objectStore('sessionSummaries').clear()
      }
      for (
        let cursor = await tx.objectStore(from).openCursor();
        cursor;
        cursor = await cursor.continue()
      ) {
        await target.put(cursor.value)
        if (to === 'sessions') {
          const summary = storedSummary(cursor.value as Session)
          await tx.objectStore('sessionSummaries').put(summary)
          summaries.push(toSessionSummary(summary))
          await tx.objectStore('syncMarks').put({id:summary.id,stamp:createId(),deleted:false})
        }
      }
      await tx.objectStore(from).clear()
    } catch (error) {
      // 同步抛出的错误不会让事务自动回滚，需显式中止，避免只提交清空和部分移入。
      abortTransaction(tx)
      throw error
    }
  }
  await Promise.all([move('sessionsStaging', 'sessions'), move('filesStaging', 'files'), tx.done])
  // 直接返回本次提交的列表，调用方无需在替换成功后再发起可能失败的读取。
  return summaries
}

/** 本地存储失败不打断对话，只在控制台留痕 */
export const reportStorageError = (action: string) => (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error(`[storage] ${action} failed`, error)
}

/** A newer local write remains dirty even when the older snapshot just committed. */
export const noteSyncCommit = async (scope:string,id:string,stamp:string|undefined,remote:string) => {
  await (await getDB()).put('syncBases',{key:scope+'|'+id,scope,id,stamp,remote})
}

/** Keep the proposed pointer when the application loses the commit response. */
export const stageSyncCommit = async (scope:string,rows:Array<{id:string;stamp?:string;ref:string}>) => {
  const tx=(await getDB()).transaction('syncBases','readwrite')
  try{
    for(const row of rows){
      const key=scope+'|'+row.id
      const existing=await tx.store.get(key)
      await tx.store.put({...existing,key,scope,id:row.id,staged:{stamp:row.stamp,ref:row.ref}})
    }
    await tx.done
  }catch(error){abortTransaction(tx);await tx.done.catch(()=>{});throw error}
}

// Keep v2 in a separate database so the Build 26 rollback can still open
// chat history. Before discarding the durable outbox, record both the
// verified event and the incorporated revision; crashes cause a safe replay.
let journalDB:Promise<IDBPDatabase<JournalDB>>|undefined
const getJournalDB=()=>journalDB??=openDB<JournalDB>('deck-chat-journal-v2',1,{
  upgrade(db){
    db.createObjectStore('journalEvents',{keyPath:['scope','change.id']}).createIndex('scope','scope')
    db.createObjectStore('journalOutbox',{keyPath:['scope','id']}).createIndex('scope','scope')
  },
}).catch(error=>{journalDB=undefined;throw error})
export const journalCache=(scope:string)=>({
  load:async()=> (await (await getJournalDB()).getAllFromIndex('journalEvents','scope',scope)).map(x=>x.change),
  add:async (rows:readonly JournalChange[])=>{
    const tx=(await getJournalDB()).transaction('journalEvents','readwrite')
    await Promise.all([...rows.map(change=>tx.store.put({scope,change})),tx.done])
  },
})
export const journalOutbox=async(scope:string)=> (await getJournalDB()).getAllFromIndex('journalOutbox','scope',scope)
export const stageJournalEvent=async(scope:string,id:string,stamp:string|undefined,event:PreparedJournalChange)=>{
  if((await (await getDB()).get('syncMarks',id))?.stamp!==stamp)return false
  const tx=(await getJournalDB()).transaction('journalOutbox','readwrite')
  const prior=await tx.store.get([scope,id])
  if(!prior)await tx.store.add({scope,id,stamp,event})
  await tx.done
  return !prior
}
export const acknowledgeJournalEvent=async(scope:string,id:string,event:string,change:JournalChange)=>{
  const journal=await getJournalDB()
  const row=await journal.get('journalOutbox',[scope,id])
  if(!row||row.event.id!==event||change.id!==event)return false
  await journal.put('journalEvents',{scope,change})
  await noteSyncCommit(scope,id,row.stamp,event)
  const tx=journal.transaction('journalOutbox','readwrite')
  if((await tx.store.get([scope,id]))?.event.id===event)await tx.store.delete([scope,id])
  await tx.done
  return true
}
