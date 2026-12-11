import { useState } from 'react'
import { useSettings } from '../../services/settings.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { QuestionGlyph } from './glyphs.js'
import { latencyLabel, speedLabel, telemetryText } from './text.js'
import styles from './Telemetry.module.css'

export const ReplyPerformance = ({ message }: { message: AssistantMessage }) => {
  const [open, setOpen] = useState(false)
  const locale = useSettings(state => state.locale)
  const t = telemetryText[locale]
  const first = message.performance?.firstTokenMs
  const rate = message.performance?.decodeTokensPerSecond
  return <>
    <IconButton icon={<QuestionGlyph />} tooltip={t.reply} tooltipPlacement="bottom"
      aria-haspopup="dialog" onClick={() => setOpen(true)} />
    {open && <Modal title={t.reply} className={styles.panel} closable onClose={() => setOpen(false)}>
      <dl>
        <div className={styles.line}><dt>{t.first}</dt><dd className={styles.value}>{latencyLabel(locale, first)}</dd></div>
        <div className={styles.line}><dt>{t.speed}</dt><dd className={styles.value}>{speedLabel(locale, rate)}</dd></div>
      </dl>
      <p className={styles.caption}>{t.timing}</p>
      {first === undefined && <p className={styles.caption}>{t.noFirst}</p>}
      {rate === undefined && <p className={styles.caption}>{t.noSpeed}</p>}
    </Modal>}
  </>
}

