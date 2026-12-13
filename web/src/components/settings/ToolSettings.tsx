import { SettingsDisclosure } from './SettingsDisclosure.js'
import { SettingsSelect } from './SettingsSelect.js'
import { useSettings } from '../../services/settings.js'
import {setToolLimit,toolLimits,useToolLimit} from '../../services/chat/toolLoop.js'
import ui from './ModelSettings.module.css'

import { ImageGenerationSettings } from './ImageGenerationSettings.js'
import { WebSearchSettings } from './WebSearchSettings.js'

type Props = { target: 'image' | 'search' | null; showModels: () => void }

export function ToolSettings({ target, showModels }: Props) {
  const limit=useToolLimit(state=>state.limit)
  const locale=useSettings(state=>state.locale)
  const toolLabel=locale==='en-US'?'Tool calls per turn':locale==='zh-TW'?'單次對話工具呼叫次數上限':'单次对话工具调用次数上限'
  const toolHint=locale==='en-US'?'All built-in tools share this limit. It resets for each message you send.':
    locale==='zh-TW'?'內建工具共用此上限；每次傳送訊息重新計算。':'内置工具共用此上限；每次发送消息重新计算。'
  return <>
    <WebSearchSettings direct={target === 'search'} showModels={showModels} />
    <ImageGenerationSettings direct={target === 'image'} />
    <SettingsDisclosure heading={toolLabel} detail={limit} data-testid="tools-limit">
      <label className={ui.field}>
        <SettingsSelect aria-label={toolLabel} value={limit} onValueChange={picked =>setToolLimit(Number(picked))}>
          {toolLimits.map(n=><option key={n} value={n}>{n}</option>)}
        </SettingsSelect>
      </label>
      <p className={ui.detail}>{toolHint}</p>
    </SettingsDisclosure>
  </>
}
