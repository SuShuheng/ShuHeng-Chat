import { useSettings } from '../../../services/settings.js'
const en = { share:'Share', quote:'Reference next turn', more:'More options', shareImage:'This image', sharePrompt:'Share prompt', copyPrompt:'Copy prompt',
  saved:'Image saved to Photos', downloading:'Download started', copied:'Prompt copied', privateNote:'Only the prompt text is shared. No public link is created.',
  photosDenied:'Allow access to add photos in Settings, or share the original file.', whole:'Edit', markup:'Markup', resize:'Resize', remove:'Remove',
  shareFailed:'Could not share this item.', zoom:'Zoom', images:'images', editPending:'Editing image', ratios:['Widescreen','Landscape','Portrait','Tall','Square'], sendRatio:'Generate at {ratio}', resizePrompt:'Recompose this image at {ratio}. Keep the main subject and style without stretching the image.', clearRatio:'Cancel size change' }
const zh:typeof en = { share:'分享', quote:'引用到下一轮', more:'更多选项', shareImage:'这张图片', sharePrompt:'分享提示词', copyPrompt:'复制提示词',
  saved:'图像已保存到照片', downloading:'已开始下载', copied:'已复制提示词', privateNote:'仅分享提示词文字，不创建公开链接。',
  photosDenied:'请在系统设置允许添加照片，或使用「分享」导出原图。', whole:'编辑', markup:'标注', resize:'调整大小', remove:'移除',
  shareFailed:'未能分享此内容。', zoom:'缩放', images:'张图片', editPending:'正在编辑图片', ratios:['宽屏','横向','竖屏','纵向','方形'], sendRatio:'按 {ratio} 生成', resizePrompt:'将图片重构为宽高比 {ratio}，保留主要内容和原有风格，不拉伸画面。', clearRatio:'取消调整比例' }
const tw:typeof en = { share:'分享', quote:'引用至下一輪', more:'更多選項', shareImage:'這張圖片', sharePrompt:'分享提示詞', copyPrompt:'複製提示詞',
  saved:'圖片已儲存至照片', downloading:'已開始下載', copied:'已複製提示詞', privateNote:'僅分享提示詞文字，不建立公開連結。',
  photosDenied:'請在系統設定允許加入照片，或透過「分享」匯出原圖。', whole:'編輯', markup:'標註', resize:'調整大小', remove:'移除',
  shareFailed:'無法分享此內容。', zoom:'縮放', images:'張圖片', editPending:'正在編輯圖片', ratios:['寬螢幕','橫向','直螢幕','縱向','方形'], sendRatio:'依 {ratio} 生成', resizePrompt:'將圖片重新構圖為長寬比 {ratio}，保留主要內容和原有風格，不拉伸畫面。', clearRatio:'取消調整比例' }
export const useViewerLabels=()=>useSettings(s=>s.locale==='zh-CN'?zh:s.locale==='zh-TW'?tw:en)
