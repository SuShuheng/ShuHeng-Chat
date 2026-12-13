import { trackDiagnostic } from '../diagnosticActions.js'
import { formatDate } from '../../utils/format.js'
import * as db from './db.js'
import type { ImportProgressCallback } from './history/importArchive.js'
import { replaceHistory, useChatStore } from './store.js'
import type { Session } from './types.js'

export { BackupError } from './history/errors.js'

// 导入、导出与全部删除串行处理，避免读取归档时数据被清空或两个替换事务交错。
let backupQueue: Promise<unknown> = Promise.resolve()

const enqueueBackup = <T>(run: () => Promise<T>): Promise<T> => {
  const task = backupQueue.then(run)
  backupQueue = task.catch(() => {})
  return task
}

const backupFileName = (date: Date) => `deepseek_data-${formatDate(date)}.zip`

/** 导出为历史会话导出格式的 ZIP，可再次导入。 */
export const exportHistory = (ids?: readonly string[]): Promise<{ name: string; blob: Blob }> => {
  const selected = ids === undefined ? undefined : new Set(ids)
  return trackDiagnostic('historyExport',()=>enqueueBackup(async () => {
    // 列表和已加载内容保留导出开始时的快照；未打开的会话逐条读取，不填满详情缓存。
    const { sessions, sessionCache } = useChatStore.getState()
    const summaries = selected ? sessions.filter(session => selected.has(session.id)) : sessions
    if (selected && (!selected.size || summaries.length!==selected.size)) throw new Error('Selected conversations are no longer available')
    async function* readSessions(): AsyncGenerator<Session> {
      for (const summary of summaries) {
        const session = Object.hasOwn(sessionCache, summary.id)
          ? sessionCache[summary.id]
          : await db.loadSession(summary.id)
        if (!session) {
          throw new Error(`History session disappeared during export: ${summary.id}`)
        }
        // 详情读取期间可能重命名，归档标题与开始时的列表保持一致。
        yield { ...session, ...summary }
      }
    }
    const { exportArchive } = await import('./history/exportArchive.js')
    const now = new Date()
    const blob = await exportArchive(readSessions())
    const name = selected
      ? backupFileName(now).replace(/\.zip$/, selected.size===1 ? '-chat.zip' : '-selected.zip')
      : backupFileName(now)
    return { name, blob }
  }))
}

/**
 * 确认覆盖后调用：先检查 ZIP 格式与版本，校验失败时保留正在生成的回答；
 * 通过后从 ZIP 流式写入暂存，成功才替换原有会话与图片原件。返回导入的会话数。
 */
export const importHistory = (file: File, onProgress?: ImportProgressCallback): Promise<number> =>
  trackDiagnostic('historyImport',()=>enqueueBackup(async () => {
    const { checkArchiveFormat, importArchive } = await import('./history/importArchive.js')
    await checkArchiveFormat(file)
    return replaceHistory(() => importArchive(file, onProgress))
  }))

/** 确认删除后调用：以空历史原子替换全部本地会话与附件，保留 API Key 和其他设置。 */
export const clearHistory = (): Promise<void> =>
  trackDiagnostic('historyClear',()=>enqueueBackup(async () => {
    await replaceHistory(async () => {})
  }))
