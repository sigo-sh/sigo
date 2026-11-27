import { QueryClient } from "@tanstack/react-query";
import { createRouter, type RouterHistory } from "@tanstack/react-router";

import type { DesktopWorkbench } from "./desktop-workbench.ts";
import { routeTree } from "./routeTree.gen.ts";

/** 路由上下文：壳的种类（桌面工作台或浏览器）、桌面 bridge（只在桌面壳下存在）与页面共用的 `QueryClient`。 */
export type RouterContext = (
  | { shell: "desktop"; desktop: DesktopWorkbench }
  | { shell: "browser"; desktop?: never }
) & { queryClient: QueryClient };

/** 路由工厂：应用入口和测试共用；测试注入假 context 与 memory history。 */
export function createAppRouter(context: RouterContext, history?: RouterHistory) {
  return createRouter({ routeTree, context, ...(history && { history }) });
}

/** 按当前环境识别壳：构建期在 Node 里预渲染 SPA 壳时没有 `window`，按浏览器壳处理。 */
export function detectRouterContext(queryClient: QueryClient): RouterContext {
  const desktop = typeof window === "undefined" ? undefined : window.desktopWorkbench;
  return desktop ? { shell: "desktop", desktop, queryClient } : { shell: "browser", queryClient };
}

/** TanStack Start 的路由入口：启动时创建 `QueryClient`、识别壳，再调路由工厂。 */
export function getRouter() {
  return createAppRouter(detectRouterContext(new QueryClient()));
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
