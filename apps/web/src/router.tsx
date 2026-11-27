import { isRelayId } from "@sigo/relay/contract";
import { QueryClient } from "@tanstack/react-query";
import { createRouter, type RouterHistory } from "@tanstack/react-router";

import type { AccountNotice } from "./features/account/account-session.ts";
import { readDesktopBridge, type DesktopWorkbench } from "./features/desktop/desktop-workbench.ts";
import { RouteError, RouteNotFound, RoutePending } from "./route-states.tsx";
import { routeTree } from "./routeTree.gen.ts";

/**
 * 路由上下文：壳的种类（桌面工作台或浏览器）、桌面 bridge 与本机环境 id（只在桌面壳下存在；id 已校验，
 * preload 没给出合法值时为 undefined）、页面共用的 `QueryClient`。
 */
export type RouterContext = (
  | { shell: "desktop"; desktop: DesktopWorkbench; localEnvironmentId: string | undefined }
  | { shell: "browser"; desktop?: never; localEnvironmentId?: never }
) & { queryClient: QueryClient };

/** 路由工厂：应用入口和测试共用；测试注入假 context 与 memory history。 */
export function createAppRouter(context: RouterContext, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context,
    defaultPendingComponent: RoutePending,
    // 数据一到就换下加载态，不按默认的 500ms 最短展示时长扣住页面。
    defaultPendingMinMs: 0,
    defaultErrorComponent: RouteError,
    // 未知地址整页显示「找不到这个页面」，不在工作台之类的父路由里半截渲染。
    notFoundMode: "root",
    defaultNotFoundComponent: RouteNotFound,
    ...(history && { history }),
  });
}

/** 按当前环境识别壳：构建期在 Node 里预渲染 SPA 壳时没有 `window`，按浏览器壳处理。 */
export function detectRouterContext(queryClient: QueryClient): RouterContext {
  const desktop = readDesktopBridge();
  if (!desktop) return { shell: "browser", queryClient };
  const localEnvironmentId = isRelayId(desktop.environmentId) ? desktop.environmentId : undefined;
  return { shell: "desktop", desktop, localEnvironmentId, queryClient };
}

/** TanStack Start 的路由入口：启动时创建 `QueryClient`、识别壳，再调路由工厂。 */
export function getRouter() {
  return createAppRouter(detectRouterContext(new QueryClient()));
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
  interface HistoryState {
    /** 带到 `/login` 的一次性提示；读取时仍按外部输入校验（`readAccountNotice`）。 */
    accountNotice?: AccountNotice;
  }
}
