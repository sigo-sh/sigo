// 首页底部标签栏的跨平台入口：Metro 按后缀分派，iOS 取 `HomeTabBar.ios.tsx`（FloatingTabBar 悬浮玻璃胶囊），
// Android 取 `HomeTabBar.android.tsx`（M3 NavigationBar）。本文件只给类型检查与测试用，
// 走不带 SwiftUI 依赖的 M3 实现；它和两个平台文件导出同一组名字。
export { NavigationBar as HomeTabBar } from "../navigation-bar/NavigationBar.android.tsx";

/** 内容区要给标签栏让出的底部高度：iOS 悬浮胶囊要让，M3 导航栏占布局不用让。 */
export const HOME_TAB_BAR_CLEARANCE: number = 0;
