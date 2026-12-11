import { useSettings } from '../../../services/settings.js'

const en = {
  mode: 'Generate image', generating: 'Generating images', open: 'View images', close: 'Close', prev: 'Previous image', next: 'Next image',
  zoomOut: 'Zoom out', zoomIn: 'Zoom in', reset: 'Reset zoom', save: 'Save image', saveFailed: 'Could not save the image.',
  edit: 'Edit this image', editTitle: 'Edit image', prompt: 'Describe what should change',
  brush: 'Mark area', erase: 'Erase mark', undo: 'Undo', clear: 'Clear marks', submit: 'Send edit',
  mask: 'Optional: mark the area you want to change. Leave it blank to edit the whole image.',
  maskFailed: 'Could not create the mask. Clear the marks or try again.', alt: 'Generated image',
  sizeMismatch: 'Different from the requested size', auth: 'Magpie rejected the credentials. Check the Magpie connection in settings.',
  quota: 'Magpie reports insufficient balance or quota.', invalid: 'Magpie could not accept this image, mask, or request.',
  model: 'The selected Magpie image model is unavailable. Check the image model in settings.',
  rate: 'Magpie is limiting image requests. Try again shortly.',
  inactive: 'Return to the app to start this image task.', notSaved:'The task could not be saved. No image request was sent.',
  failed: 'Image generation failed.', unknown: 'The provider may still have processed this request. It will not be retried automatically.',
  noImages: 'No images were returned.', retry: 'Retry missing images', full: 'Generate a new batch',
}

type Labels = typeof en
const zh: Labels = {
  mode: '生图', generating: '正在生成图片', open: '查看图片', close: '关闭', prev: '上一张', next: '下一张',
  zoomOut: '缩小', zoomIn: '放大', reset: '重置缩放', save: '保存图片', saveFailed: '未能保存图片。',
  edit: '编辑这张图片', editTitle: '编辑图片', prompt: '描述你想修改的内容',
  brush: '标记区域', erase: '擦除标记', undo: '撤销', clear: '清空标记', submit: '发送修改',
  mask: '可选：标出要修改的区域。不标记则编辑整张图片。',
  maskFailed: '未能生成蒙版。请清空标记或再试一次。', alt: '生成的图片',
  sizeMismatch: '与请求尺寸不同', auth: 'Magpie 拒绝了凭据，请在设置中检查 Magpie 连接。',
  quota: 'Magpie 返回余额或额度不足。', invalid: 'Magpie 不接受这张图片、蒙版或请求参数。',
  model: '所选的 Magpie 生图模型不可用，请在设置中检查生图模型。',
  rate: 'Magpie 正在限制请求频率，请稍后再试。',
  inactive: '请返回书蘅 Chat 后再启动图片任务。', notSaved:'任务未能保存，没有发送图片请求。',
  failed: '图片生成失败。', unknown: '服务商可能已经处理了这次请求，不会自动重试。',
  noImages: '没有返回图片。', retry: '重试缺少的图片', full: '重新生成一组',
}
const tw: Labels = {
  mode: '生圖', generating: '正在生成圖片', open: '檢視圖片', close: '關閉', prev: '上一張', next: '下一張',
  zoomOut: '縮小', zoomIn: '放大', reset: '重設縮放', save: '儲存圖片', saveFailed: '未能儲存圖片。',
  edit: '編輯這張圖片', editTitle: '編輯圖片', prompt: '描述你想修改的內容',
  brush: '標記區域', erase: '擦除標記', undo: '復原', clear: '清除標記', submit: '傳送修改',
  mask: '選填：標出要修改的區域。不標記則編輯整張圖片。',
  maskFailed: '未能產生遮罩。請清除標記或再試一次。', alt: '生成的圖片',
  sizeMismatch: '與請求尺寸不同', auth: 'Magpie 拒絕了憑證，請在設定中檢查 Magpie 連線。',
  quota: 'Magpie 回傳餘額或額度不足。', invalid: 'Magpie 不接受這張圖片、遮罩或請求參數。',
  model: '所選的 Magpie 生圖模型不可用，請在設定中檢查生圖模型。',
  rate: 'Magpie 正在限制請求頻率，請稍後再試。',
  inactive: '請返回書蘅 Chat 後再啟動圖片任務。', notSaved:'任務未能儲存，沒有傳送圖片請求。',
  failed: '圖片生成失敗。', unknown: '服務商可能已處理這次請求，不會自動重試。',
  noImages: '沒有傳回圖片。', retry: '重試缺少的圖片', full: '重新生成一組',
}
export const useImageLabels = () => useSettings(state =>
  state.locale === 'zh-CN' ? zh : state.locale === 'zh-TW' ? tw : en
)
