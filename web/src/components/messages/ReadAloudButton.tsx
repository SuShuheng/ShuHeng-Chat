import { isNative, useNativeProvider } from '../../services/api/nativeBridge.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { useTranslate } from '../../i18n/index.js'
import {
  describeReadAloudError,
  toggleReadAloud,
  useReadAloud,
} from '../../services/speech/readAloud.js'
import { IconPlayMediaOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { ReadingBars } from './ReadingBars.js'

/** 朗读按钮：未朗读时点击开始，加载中或朗读中点击停止；只发送已抽出的可朗读正文 */
export const ReadAloudButton = ({ messageId, text }: { messageId: string; text: string }) => {
  const t = useTranslate()
  const officialKeyReady = useNativeProvider(state => state.status?.officialKeyReady === true)
  const status = useReadAloud((state) => (state.messageId === messageId ? state.status : 'idle'))
  return (
    <IconButton
      icon={status === 'idle' ? <IconPlayMediaOutline16 /> : <ReadingBars mode={status} />}
      tooltip={status === 'idle' ? t('ttsPlay') : t('ttsStop')}
      tooltipPlacement="bottom"
      disabled={!text}
      onClick={() => {
        if (status === 'idle' && isNative && !officialKeyReady) { openSettings('provider'); return }
        toggleReadAloud(messageId, text, (error) => showToast(describeReadAloudError(error)))
      }}
    />
  )
}
