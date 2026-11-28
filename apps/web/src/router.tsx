import { isRelayId } from "@sigo/relay/contract";
import { QueryClient } from "@tanstack/react-query";
import { createRouter, type RouterHistory } from "@tanstack/react-router";

import type { AccountNotice } from "./features/account/account-session.ts";
import { readDesktopBridge, type DesktopWorkbench } from "./features/desktop/desktop-workbench.ts";
import { readLocalEnvironmentMark } from "./features/environment/local-session.ts";
import { RouteError, RouteNotFound, RoutePending } from "./route-states.tsx";
import { routeTree } from "./routeTree.gen.ts";

/**
 * 路由上下文（ADR-0014）：两个正交维度，加上页面共用的 `QueryClient`。
 * - `local`：本机环境连接。有，就是直接连这台电脑的 Companion（桌面窗口经主进程、本机浏览器经同源 `/api`），
 *   带本机环境 id（已校验；桌面 preload 没给出合法值时为 undefined，守卫转错误态）。托管 Web 没有。
 * - `host`：原生壳（Host）。只有桌面有，是 preload 给出的 bridge。
 */
export interface RouterContext {
  local?: LocalEnvironment;
  host?: DesktopWorkbench;
  queryClient: QueryClient;
}

/** 本机环境连接。 */
export interface LocalEnvironment {
  readonly environmentId: string | undefined;
}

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

/**
 * 按当前环境识别两个维度：桌面 bridge 给出 Host 与本机环境 id；本机工作台页面（Companion 托管的壳）带本机环境标记。
 * 构建期在 Node 里预渲染 SPA 壳时没有 `window`，两者都没有。
 */
export function detectRouterContext(queryClient: QueryClient): RouterContext {
  const host = readDesktopBridge();
  if (host) {
    const environmentId = isRelayId(host.environmentId) ? host.environmentId : undefined;
    return { host, local: { environmentId }, queryClient };
  }
  const marked = readLocalEnvironmentMark();
  if (marked === undefined) return { queryClient };
  return { local: { environmentId: isRelayId(marked) ? marked : undefined }, queryClient };
}

/** TanStack Start 的路由入口：启动时创建 `QueryClient`、识别两个维度，再调路由工厂。 */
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
