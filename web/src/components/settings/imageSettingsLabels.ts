import { useSettings } from '../../services/settings.js'

const labels = {
  heading: ['生图', '圖像生成', 'Image generation'],
  description: ['生图使用 Magpie 的连接和额度，与对话模型分开。', '圖像生成使用 Magpie 的連線與額度，與對話模型分開。', 'Uses your Magpie connection and allowance, independent of your chat model.'],
  model: ['生图模型', '圖像生成模型', 'Image model'],
  current: ['未在本次目录中验证', '未在本次目錄中驗證', 'Not verified in this catalog'],
  builtin: ['内置默认', '內建預設', 'Built-in default'],
  sync: ['同步生图模型', '同步圖像模型', 'Sync image models'],
  syncing: ['正在同步…', '正在同步…', 'Syncing…'],
  synced: ['已同步 Magpie 生图目录。', '已同步 Magpie 圖像目錄。', 'Magpie image catalog synced.'],
  unavailable: ['暂时无法读取 Magpie 生图目录。请检查连接和 Key 权限，或手动输入模型 ID。', '暫時無法讀取 Magpie 圖像目錄。請檢查連線與金鑰權限，或手動輸入模型 ID。', 'Could not load the Magpie image catalog. Check the connection and key permissions, or enter the model ID manually.'],
  empty: ['当前连接未返回生图模型。手填 ID 不代表该模型可用。', '目前連線未回傳圖像模型。手動填入 ID 不代表該模型可用。', 'This connection returned no image models. Entering an ID does not verify availability.'],
  manual: ['手动指定模型 ID', '手動指定模型 ID', 'Enter a model ID manually'],
  manualID: ['完整模型 ID', '完整模型 ID', 'Full model ID'],
  apply: ['设为生图默认', '設為圖像生成預設', 'Set as image default'],
  saved: ['已保存生图模型。', '已儲存圖像生成模型。', 'Image model saved.'],
  invalidID: ['请输入完整的“提供商/模型”ID，例如 codex/gpt-image-2。', '請輸入完整的「提供商/模型」ID，例如 codex/gpt-image-2。', 'Use a complete provider/model ID, such as codex/gpt-image-2.'],
  resolution: ['默认分辨率', '預設解析度', 'Default resolution'],
  auto: ['自动', '自動', 'Auto'],
  square: ['正方形 · 1024 × 1024', '正方形 · 1024 × 1024', 'Square · 1024 × 1024'],
  landscape: ['横版 · 1536 × 1024', '橫向 · 1536 × 1024', 'Landscape · 1536 × 1024'],
  portrait: ['竖版 · 1024 × 1536', '直向 · 1024 × 1536', 'Portrait · 1024 × 1536'],
  sizeNote: ['具体支持的尺寸由生图模型决定；不确定时选「自动」。', '實際支援的尺寸取決於圖像模型；不確定時請選「自動」。', 'The model determines which dimensions it accepts. Choose Auto if unsure.'],
  backgroundRecovery: ['后台取回图片', '背景取回圖片', 'Recover images in background'],
  backgroundRecoveryNote: [
    '允许你的 HTTPS Magpie 网关暂存生成结果约 1 小时。仅限生图和整图编辑，不支持时沿用直连，涂鸦蒙版与聊天正文不暂存。',
    '允許你的 HTTPS Magpie 閘道暫存生成結果約 1 小時。僅限生成與整圖編輯，不支援時沿用直連，塗鴉遮罩與聊天正文不暫存。',
    'Your HTTPS Magpie gateway may retain generated images for about one hour. Unsupported gateways use the direct connection. Masked edits and chat text are not stored.',
  ],
  thinking: ['生图思考档位', '圖像生成思考檔位', 'Image reasoning level'],
  modelDefault: ['模型默认', '模型預設', 'Model default'],
  noThinkingOptions: ['该模型没有已确认可设置的思考档位。不会沿用聊天的 effort。', '此模型沒有已確認可設定的思考檔位。不會沿用聊天的 effort。', 'No configurable reasoning level has been verified for this image model. Chat effort is not reused.'],
} as const

export const useImageSettingsLabels = () => {
  const locale = useSettings(state => state.locale)
  const index = locale === 'zh-TW' ? 1 : locale === 'en-US' ? 2 : 0
  return (key: keyof typeof labels) => labels[key][index]
}
