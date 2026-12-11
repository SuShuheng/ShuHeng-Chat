import { useSettings } from '../../services/settings.js'
import styles from './ChatInput.module.css'

export function ImageCommandPill() {
  const locale = useSettings(s=>s.locale)
  return <span className={styles.imageCommandPill} data-image-command>
    <span className={styles.imageCommandLabel}>{locale==='en-US'?'Image generation':locale==='zh-TW'?'圖像生成':'图像生成'}</span>
  </span>
}
