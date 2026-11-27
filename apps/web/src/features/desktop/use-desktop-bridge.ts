import { useRouteContext } from "@tanstack/react-router";

import type { DesktopWorkbench } from "./desktop-workbench.ts";

/**
 * 桌面 bridge：从 router context 读，浏览器壳下为 undefined。设置、设备这类页面用它代替模块级的
 * `desktopWorkbench` 模块常量（已删除），壳由路由决定，不在模块加载时读 `window`。
 */
export function useDesktopBridge(): DesktopWorkbench | undefined {
  return useRouteContext({ strict: false, select: (context) => context.desktop });
}
