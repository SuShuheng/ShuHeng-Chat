import { throwIfAborted } from '../../utils/abort.js'

/** Native document staging and Vision each permit one in-flight job. Wait for
 * the previous native reply even if its UI was removed before cancellation completed. */
export const attachmentWorkQueue = () => {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(signal:AbortSignal, work:()=>Promise<T>):Promise<T> => {
    const next = tail.then(() => { throwIfAborted(signal); return work() })
    tail = next.catch(() => {})
    return next
  }
}
