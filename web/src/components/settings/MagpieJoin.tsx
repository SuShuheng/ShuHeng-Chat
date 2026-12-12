import { SettingsDisclosure } from './SettingsDisclosure.js'
import {SettingsSecret} from './SettingsControls.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useEffect, useRef, useState } from 'react'
import { sendNativeMessage } from '../../services/api/nativeBridge.js'
import { acceptModelConnection, type Connection } from '../../services/models/catalog.js'
import { useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import ui from './ModelSettings.module.css'

const text = {
  'zh-CN': {
    join: '通过 Join 登录', rejoin: '通过 Join 重新登录', base: 'Magpie 服务域名或 IP:端口',
    pass: 'Join 加入密码', submit: '加入并保存 API Key', browser: '在浏览器打开 /join',
    transport: '服务协议', lanOnly: '公网请用 HTTPS；HTTP 仅用于受信任的局域网。',
    hostRefused: 'Magpie 拒绝此公网域名。请在服务器上设置 MAGPIE_PUBLIC_URL 为该 HTTPS 地址。',
    routeError: '这个地址没有返回 Magpie Join 接口。请检查端口、协议和反向代理。',
    forbidden: 'Magpie 拒绝连接，请检查网关共享和反向代理。',
    done: '已保存此设备的专属 API Key。', waiting: '正在加入…',
    info: '使用你填写的 Magpie 地址和 Join 密码，为本设备创建专属密钥。重新登录会创建新密钥；旧密钥可在 Magpie 网关设置中撤销。',
    unsupported: '当前 Magpie 未启用密码加入，或不支持 Join 接口。',
    invalid: '请输入有效域名或局域网 IP:端口。公网地址需使用 HTTPS。',
    wrong: 'Join 密码不正确。', rate: '尝试太频繁，请稍后再试。',
    fail: '未能完成加入，请检查地址、网络和 Magpie 的共享设置。',
  },
  'zh-TW': {
    join: '透過 Join 登入', rejoin: '透過 Join 重新登入', base: 'Magpie 服務網域或 IP:連接埠',
    pass: 'Join 加入密碼', submit: '加入並儲存 API Key', browser: '在瀏覽器開啟 /join',
    transport: '服務協定', lanOnly: '公開網路請用 HTTPS；HTTP 僅供受信任的區域網路使用。',
    hostRefused: 'Magpie 拒絕此公開網域。請在伺服器設定 MAGPIE_PUBLIC_URL 為該 HTTPS 位址。',
    routeError: '此位址沒有回傳 Magpie Join 介面。請檢查連接埠、協定及反向代理。',
    forbidden: 'Magpie 拒絕連線，請檢查閘道共享和反向代理。',
    done: '已儲存此裝置的專屬 API Key。', waiting: '正在加入…',
    info: '使用你填寫的 Magpie 位址和 Join 密碼，為此裝置建立專屬金鑰。重新登入會建立新金鑰；舊金鑰可在 Magpie 閘道設定中撤銷。',
    unsupported: '目前的 Magpie 未啟用密碼加入，或不支援 Join 介面。',
    invalid: '請輸入有效的網域或區域網路 IP:連接埠。公開位址須使用 HTTPS。',
    wrong: 'Join 密碼不正確。', rate: '嘗試太頻繁，請稍後再試。',
    fail: '無法完成加入，請檢查位址、網路和 Magpie 的共享設定。',
  },
  'en-US': {
    join: 'Sign in with Join', rejoin: 'Sign in again with Join', base: 'Magpie domain or IP:port',
    pass: 'Join password', submit: 'Join and save API key', browser: 'Open /join in browser',
    transport: 'Service protocol', lanOnly: 'Use HTTPS for public servers. HTTP is for trusted local networks only.',
    hostRefused: 'Magpie rejected this public hostname. Set MAGPIE_PUBLIC_URL to its HTTPS address on the server.',
    routeError: 'This address did not return the Magpie Join API. Check the port, protocol and reverse proxy.',
    forbidden: 'Magpie refused the connection. Check gateway sharing and the reverse proxy.',
    done: 'Saved the API key for this device.', waiting: 'Joining…',
    info: 'Your Magpie address and Join password create a key for this device. Signing in again creates a new key. Revoke the old one from Magpie’s gateway settings if needed.',
    unsupported: 'Password joining is off, or this Magpie does not support Join.',
    invalid: 'Enter a valid domain or LAN IP:port. Public addresses require HTTPS.',
    wrong: 'The Join password is incorrect.', rate: 'Too many attempts. Try again later.',
    fail: 'Could not join. Check the address, network, and Magpie sharing settings.',
  },
} as const

export const MagpieJoin = ({ original, onSaved }: { original?: Connection; onSaved: (id: string) => void }) => {
  const t = text[useSettings(s => s.locale)]
  const [open, setOpen] = useState(false)
  const [base, setBase] = useState(() => (original?.base ?? '').replace(/^https?:\/\//i, ''))
  const [transport, setTransport] = useState<'https' | 'http'>(
    () => original?.base.toLowerCase().startsWith('http://') ? 'http' : 'https'
  )
  const address = transport + '://' + base.trim()
  const changeAddress = (value: string) => {
    const pasted = /^\s*(https?):\/\//i.exec(value)
    if (pasted) {
      setTransport(pasted[1]?.toLowerCase() === 'http' ? 'http' : 'https')
      setBase(value.slice(pasted[0].length))
    } else {
      setBase(value)
    }
    setStatus(undefined)
  }
  const [password, setPassword] = useState('')
  const [status, setStatus] = useState<keyof typeof t>()
  const busy = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  const failure = (error: unknown) => {
    const value = String(error)
    setStatus(value.includes('magpie-join-address') ? 'invalid' :
      value.includes('magpie-join-disabled') ? 'unsupported' :
      value.includes('magpie-join-host') ? 'hostRefused' :
      value.includes('magpie-join-route') ? 'routeError' :
      value.includes('magpie-join-forbidden') ? 'forbidden' :
      value.includes('magpie-join-password') ? 'wrong' :
      value.includes('magpie-join-rate') ? 'rate' : 'fail')
  }
  const submit = async () => {
    if (busy.current || !base.trim() || !password) return
    busy.current = true
    setWaiting(true)
    setStatus(undefined)
    const secret = password
    setPassword('')
    try {
      const saved = acceptModelConnection(await sendNativeMessage({
        op: 'magpieJoin', ...(original ? { id: original.id } : {}), base: address, password: secret,
      }))
      setStatus('done')
      onSaved(saved.id)
    } catch (error) { failure(error) }
    finally { busy.current = false; setWaiting(false) }
  }
  return <SettingsDisclosure heading={original?.hasKey ? t.rejoin : t.join} open={open} onToggle={event => {
    setOpen(event.currentTarget.open)
    if (!event.currentTarget.open) { setPassword(''); setStatus(undefined) }
  }}>
    <form className={ui.section} onSubmit={event => { event.preventDefault(); void submit() }}>
      <p className={ui.detail}>{t.info}</p>
      <label className={ui.field}>{t.transport}
        <SettingsSelect aria-label={t.transport} value={transport} disabled={waiting} onValueChange={picked => {
          setTransport(picked === 'http' ? 'http' : 'https')
          setStatus(undefined)
        }}>
          <option value="https">HTTPS</option>
          <option value="http">HTTP</option>
        </SettingsSelect>
      </label>
      {transport === 'http' ? <p className={ui.detail}>{t.lanOnly}</p> : null}
      <label className={ui.field}>{t.base}
        <input ref={input} type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          placeholder="magpie.example.com" value={base} maxLength={2048} disabled={waiting}
          onChange={event => changeAddress(event.currentTarget.value)} />
      </label>
      <label className={ui.field}>{t.pass}
        <SettingsSecret autoComplete="off" value={password} maxLength={1000} disabled={waiting}
          onChange={event => setPassword(event.currentTarget.value)} />
      </label>
      <div className={ui.row}>
        <Button type="submit" disabled={waiting || !base.trim() || !password}>{waiting ? t.waiting : t.submit}</Button>
        <Button variant="outlined" disabled={waiting || !base.trim()} onClick={() => {
          setStatus(undefined)
          void sendNativeMessage({ op: 'magpieJoinBrowser', base: address }).catch(failure)
        }}>{t.browser}</Button>
      </div>
      {status ? <p role={status === 'done' ? 'status' : 'alert'} className={ui.detail}>{t[status]}</p> : null}
    </form>
  </SettingsDisclosure>
}
