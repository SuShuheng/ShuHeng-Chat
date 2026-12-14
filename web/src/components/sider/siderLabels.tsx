import { useSettings } from '../../services/settings.js'

const labels = {
  'zh-CN': {
    branch: '创建子会话', branchFailed: '未能创建子会话，请重试。', expand: '展开子会话', collapse: '收起子会话',
    simple: '聊天', agent: '智能代理',
    running: '正在运行',
    exportOne:'导出 DeepSeek ZIP', exportSelected:'导出所选对话为 DeepSeek ZIP', exportShort:'导出 ZIP', exporting:'导出中',
    pinned: '置顶', pin: '置顶对话', unpin: '取消置顶', select: '选择对话', done: '结束选择',
    selected: '已选', bulkDelete: '删除选中的对话', confirmation: '所选对话及不再被其他会话引用的本地附件将被删除，无法撤销。',
  },
  'zh-TW': {
    branch: '建立子對話', branchFailed: '無法建立子對話，請重試。', expand: '展開子對話', collapse: '收起子對話',
    simple: '聊天', agent: '智能代理',
    running: '正在執行',
    exportOne:'匯出 DeepSeek ZIP', exportSelected:'匯出所選對話為 DeepSeek ZIP', exportShort:'匯出 ZIP', exporting:'匯出中',
    pinned: '置頂', pin: '置頂對話', unpin: '取消置頂', select: '選擇對話', done: '結束選擇',
    selected: '已選', bulkDelete: '刪除選中的對話', confirmation: '所選對話及不再被其他會話引用的本機附件將被刪除，無法撤銷。',
  },
  'en-US': {
    branch: 'Create branch conversation', branchFailed: 'Could not create the branch. Try again.', expand: 'Expand branches', collapse: 'Collapse branches',
    simple: 'Chat', agent: 'Agent',
    running: 'Running',
    exportOne:'Export DeepSeek ZIP', exportSelected:'Export selected conversations as DeepSeek ZIP', exportShort:'Export ZIP', exporting:'Exporting',
    pinned: 'Pinned', pin: 'Pin conversation', unpin: 'Unpin', select: 'Select conversations', done: 'Exit selection',
    selected: 'Selected', bulkDelete: 'Delete selected conversations', confirmation: 'Selected conversations and their unshared local attachments will be deleted. This cannot be undone.',
  },
} as const
export const useSiderLabels = () => labels[useSettings(state => state.locale)]

export const PinIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 1.8 5.2 5.2L12 8l-2 2-.2 2.6-1 1L3.4 8.2l1-1L7 7l2-2 .1-3.2ZM6.2 10.9l-3.6 3.6" />
  </svg>
)
export const SelectConversationsIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <circle cx="4" cy="5" r="1.8" /><circle cx="4" cy="13" r="1.8" /><path d="M9 5h6m-6 8h6" />
  </svg>
)

export const BranchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <path d="M3 3v7a2 2 0 0 0 2 2h6m-2-2 2 2-2 2" />
  </svg>
)
