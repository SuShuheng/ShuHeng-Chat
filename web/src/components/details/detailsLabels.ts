import { useSettings } from '../../services/settings.js'

const labels = {
  'zh-CN': {
    tabs: '右侧面板', treeTab: '分支图', previewTab: '代码预览', closePane: '关闭右侧面板', closePreview: '关闭预览标签',
    expandPreview: '全屏查看', exitPreview: '退出全屏', backToChat: '返回对话',
    view: '查看分支对话',
    title: '对话分支', canvas: '对话分支图', hint: '拖动查看 · 双指缩放 · 点选节点',
    zoomIn: '放大', zoomOut: '缩小', reset: '重置视图', viewAll: '查看节点列表',
    session: '会话', user: '提问', assistant: '回答', input: '附件或空消息', reply: '暂无正文',
    unnamed: '未命名会话', loading: '正在读取对话分支…', render: '正在绘图…',
    graphError: '暂时无法绘制对话分支图。', loadingError: '未能读取全部分支，仅显示当前会话。',
    tooLarge: '分支过多，已用列表展示完整节点。', overview: '消息较多，图中只显示会话分支；节点列表包含所有消息。', list: '对话节点', jump: '跳转到此处',
    branchHere: '从这里新建分支', branchLeaf: '从当前末尾新建分支', branchSelectedLeaf: '从所选会话末尾分支', jumpError: '未能打开该节点。',
    branchError: '暂时无法新建分支，请稍后再试。', selected: '选中节点',
  },
  'zh-TW': {
    tabs: '右側面板', treeTab: '分支圖', previewTab: '程式碼預覽', closePane: '關閉右側面板', closePreview: '關閉預覽分頁',
    expandPreview: '全螢幕檢視', exitPreview: '退出全螢幕', backToChat: '返回對話',
    view: '查看分支對話',
    title: '對話分支', canvas: '對話分支圖', hint: '拖曳查看 · 雙指縮放 · 點選節點',
    zoomIn: '放大', zoomOut: '縮小', reset: '重置檢視', viewAll: '查看節點清單',
    session: '對話', user: '提問', assistant: '回答', input: '附件或空訊息', reply: '暫無內文',
    unnamed: '未命名對話', loading: '正在讀取對話分支…', render: '正在繪圖…',
    graphError: '暫時無法繪製對話分支圖。', loadingError: '未能讀取所有分支，僅顯示目前對話。',
    tooLarge: '分支過多，已用清單顯示完整節點。', overview: '訊息較多，圖中只顯示對話分支；節點清單包含所有訊息。', list: '對話節點', jump: '跳轉到此處',
    branchHere: '在此新增分支', branchLeaf: '從目前末尾新增分支', branchSelectedLeaf: '從所選對話末尾分支', jumpError: '未能開啟該節點。',
    branchError: '暫時無法新增分支，請稍後再試。', selected: '已選節點',
  },
  'en-US': {
    tabs: 'Right pane', treeTab: 'Branch graph', previewTab: 'Code preview', closePane: 'Close right pane', closePreview: 'Close preview tab',
    expandPreview: 'View fullscreen', exitPreview: 'Exit fullscreen', backToChat: 'Back to chat',
    view: 'View branch conversation',
    title: 'Conversation branches', canvas: 'Conversation branch graph', hint: 'Drag to pan · Pinch to zoom · Select a node',
    zoomIn: 'Zoom in', zoomOut: 'Zoom out', reset: 'Reset view', viewAll: 'View node list',
    session: 'Chat', user: 'Question', assistant: 'Reply', input: 'Attachment or empty message', reply: 'No reply text yet',
    unnamed: 'Untitled conversation', loading: 'Loading conversation branches…', render: 'Drawing branch graph…',
    graphError: 'Could not draw the conversation branch graph.', loadingError: 'Could not load all branches. Showing the current chat.',
    tooLarge: 'There are too many branches to draw. The list includes every node.', overview: 'The graph shows chat branches only. The node list includes all messages.', list: 'Conversation nodes', jump: 'Jump here',
    branchHere: 'Branch from here', branchLeaf: 'Branch from current end', branchSelectedLeaf: 'Branch from the selected chat end', jumpError: 'Could not open this node.',
    branchError: 'Could not create the branch. Try again in a moment.', selected: 'Selected node',
  },
} as const

export type DetailsLabels = (typeof labels)[keyof typeof labels]
export const useDetailsLabels = () => labels[useSettings(state => state.locale)]
