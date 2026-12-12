import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { setAutoReadEnabled } from '../../services/speech/autoRead.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'

const key = 'chat-demo:auto-read-deepseek-consent-v1'
let authorized = false
try { authorized = localStorage.getItem(key) === 'yes' } catch { /* usable in memory */ }

export function useAutoReadConsent() {
  const [open, setOpen] = useState(false)
  const request = (enabled: boolean) => {
    if (!enabled || authorized) setAutoReadEnabled(enabled)
    else setOpen(true)
  }
  const permissionDialog = open ? <AutoReadConsent onClose={() => setOpen(false)} onConfirm={() => {
    authorized = true
    try { localStorage.setItem(key, 'yes') } catch { /* usable in memory */ }
    setAutoReadEnabled(true)
    setOpen(false)
  }} /> : null
  return { request, permissionDialog }
}

function AutoReadConsent({ onClose, onConfirm }: { onClose: () => void; onConfirm: () => void }) {
  const t = useTranslate()
  const locale = useSettings(s => s.locale)
  const copy = locale === 'en-US' ? {
    title: 'Enable automatic read aloud?',
    body: 'Reply text selected for narration is sent to DeepSeek to generate speech, including replies from other model providers. This requires your official DeepSeek API key.',
    enable: 'Enable read aloud',
  } : locale === 'zh-TW' ? {
    title: '開啟自動朗讀？',
    body: '可朗讀的回覆正文會傳送給 DeepSeek 生成語音，包含其他模型供應商的回覆。此功能需要 DeepSeek 官方 API 金鑰。',
    enable: '開啟朗讀',
  } : {
    title: '开启自动朗读？',
    body: '可朗读的回复正文会发送给 DeepSeek 生成语音，包括其他模型服务商的回复。此功能需要 DeepSeek 官方 API 密钥。',
    enable: '开启朗读',
  }
  useEffect(() => {
    const back = (event: Event) => { event.preventDefault(); onClose() }
    document.addEventListener('seekdeck:android-back', back)
    return () => document.removeEventListener('seekdeck:android-back', back)
  }, [onClose])
  return <Modal title={copy.title} onClose={onClose} footer={<>
    <Button variant="outlined" size="m" autoFocus onClick={onClose}>{t('cancel')}</Button>
    <Button size="m" onClick={onConfirm}>{copy.enable}</Button>
  </>}>{copy.body}</Modal>
}
