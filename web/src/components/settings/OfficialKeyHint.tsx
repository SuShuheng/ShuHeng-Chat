import { useTranslate } from '../../i18n/index.js'
import { isNative, useNativeProvider } from '../../services/api/nativeBridge.js'
import { Button } from '../base/Button.js'
import { openSettings } from './settingsDialogState.js'
import styles from './OfficialKeyHint.module.css'

export const OfficialKeyHint = () => {
  const t = useTranslate()
  const keyReady = useNativeProvider(state => state.status?.officialKeyReady)
  if (!isNative || keyReady !== false) return null
  return (
    <aside className={styles.hint} aria-label={t('officialKeyConfigure')}>
      <span>{t('officialKeyHint')}</span>
      <Button className={styles.configure} variant="outlined" size="s" onClick={() => openSettings('provider')}>
        {t('officialKeyConfigure')}
      </Button>
    </aside>
  )
}
