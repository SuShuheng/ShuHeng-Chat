import { create } from 'zustand'
import { isTabletDevice } from '../../app/viewport.js'
import { resetMobileDetails } from '../details/detailsState.js'
import { closeSearchPanel } from '../search/searchPanelState.js'

/** 移动端侧边栏抽屉：顶栏菜单按钮打开，点遮罩、切换会话或开启新对话后关闭 */
export const useMobileSider = create(() => ({ open: false }))

export const openMobileSider = () => {
  if (!isTabletDevice) {
    resetMobileDetails()
    closeSearchPanel()
  }
  useMobileSider.setState({ open: true })
}

export const closeMobileSider = () => useMobileSider.setState({ open: false })
