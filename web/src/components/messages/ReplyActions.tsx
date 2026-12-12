import { useMemo } from 'react'
import type { AssistantMessage } from '../../services/chat/types.js'
import { spokenProse } from '../../services/speech/spokenProse.js'
import { ReplyPerformance } from '../telemetry/ReplyPerformance.js'
import { CopyButton } from './CopyButton.js'
import { MessageBilling } from './MessageBilling.js'
import { ReadAloudButton } from './ReadAloudButton.js'
import styles from './AssistantMessage.module.css'

const imagePlacement = /^\s*\[shuheng:(?:generated|edited)-images\]\s*$/gmu

/** The same ordered, touch-visible toolbar is used for local and restored replies. */
export function ReplyActions({ message, text, refused }: {
  message: AssistantMessage
  text: string
  refused: boolean
}) {
  // Operate solely on the visible response, not tool/analysis or the source of
  // rendered code/media. Keep registration out of the streaming render path.
  const prose = useMemo(() => text ? spokenProse(text.replace(imagePlacement, '')).trim() : '', [text])
  return <div className={styles.replyActions} data-reply-actions>
    <CopyButton text={prose} />
    <ReadAloudButton messageId={message.id} text={refused ? '' : prose} />
    <MessageBilling message={message} />
    <ReplyPerformance message={message} />
  </div>
}
