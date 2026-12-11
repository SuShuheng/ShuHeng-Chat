import { useSettings } from '../../../services/settings.js'
const en = {
  back: 'Back', edit: 'Edit image', markup: 'Markup', remove: 'Remove area',
  send: 'Send', confirm: 'Confirm markings', brush: 'Mark area', shapes: 'Shapes', erase: 'Erase mark', undo: 'Undo',
  clear: 'Clear marks', width: 'Brush size', custom: 'Custom color', color: 'Color',
  overall: 'Describe the overall edit', region: 'Mark an area', reveal: 'Tap the image to mark an area',
  regionHint: 'Tap the image to show exactly what you want to change.', drawHint: 'Mark the area you want to change.',
  prompt: 'Describe what should change', submit: 'Send edit', whole: 'Leave the image unmarked to edit the whole image.',
  noMark: 'Mark an area to remove before sending.', failed: 'The mask could not be prepared. Try fewer marks.',
  alt: 'Generated image',
  removePrompt: 'Remove the contents of the marked area. Repair the background naturally and keep the rest of the image unchanged.',
  line: 'Line', arrow: 'Arrow', rectangle: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', star: 'Star', heart: 'Heart',
}
type EditorLabels = typeof en
const zh: EditorLabels = {
  back: '返回', edit: '编辑图片', markup: '标注', remove: '移除区域',
  send: '发送', confirm: '确认标注', brush: '标记区域', shapes: '形状', erase: '擦除标记', undo: '撤销',
  clear: '清空标记', width: '画笔粗细', custom: '自定义颜色', color: '颜色',
  overall: '描述整体修改要求', region: '标记局部', reveal: '点按图像以标注局部',
  regionHint: '点按图像，添加精准的编辑说明', drawHint: '在图像上标记需要修改的区域',
  prompt: '描述你想修改的内容', submit: '发送修改', whole: '不标记则编辑整张图片。',
  noMark: '请先标记要移除的区域。', failed: '未能生成蒙版，请尝试减少标记。',
  alt: '生成的图片',
  removePrompt: '移除标记区域内的内容，自然补全背景，并保持其他区域不变。',
  line: '直线', arrow: '箭头', rectangle: '矩形', ellipse: '椭圆', triangle: '三角形', diamond: '菱形', star: '星形', heart: '心形',
}
const tw: EditorLabels = {
  back: '返回', edit: '編輯圖片', markup: '標註', remove: '移除區域',
  send: '傳送', confirm: '確認標註', brush: '標記區域', shapes: '形狀', erase: '擦除標記', undo: '復原',
  clear: '清除標記', width: '畫筆粗細', custom: '自訂顏色', color: '顏色',
  overall: '描述整體修改需求', region: '標記局部', reveal: '點按圖像以標註局部',
  regionHint: '點按圖像，加入精準的編輯說明', drawHint: '在圖像上標記需要修改的區域',
  prompt: '描述你想修改的內容', submit: '傳送修改', whole: '不標記則編輯整張圖片。',
  noMark: '請先標記要移除的區域。', failed: '未能產生遮罩，請嘗試減少標記。',
  alt: '生成的圖片',
  removePrompt: '移除標記區域內的內容，自然補全背景，並保持其他區域不變。',
  line: '直線', arrow: '箭頭', rectangle: '矩形', ellipse: '橢圓', triangle: '三角形', diamond: '菱形', star: '星形', heart: '心形',
}
export const useEditorLabels = () => useSettings(({locale}) => locale === 'zh-CN' ? zh : locale === 'zh-TW' ? tw : en)
