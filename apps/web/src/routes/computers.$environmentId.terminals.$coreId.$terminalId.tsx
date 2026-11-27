import { createFileRoute } from "@tanstack/react-router";

import { terminalParamsSchema } from "../features/terminals/terminal-links.ts";
import { TerminalRouteError, TerminalRoutePage } from "../features/terminals/terminal-page.tsx";

// 单个终端的查看页，嵌套在所在电脑的工作台下：复制、刷新、在另一个受信浏览器里打开都落在同一个终端上。
// 守卫（环境 id、登录）由父路由做；侧栏、连接状态和中继隧道归父路由的工作台，切终端不重连电脑。
// 终端流和输入是长连接，留在页面组件里，不放进 loader。
export const Route = createFileRoute("/computers/$environmentId/terminals/$coreId/$terminalId")({
  params: {
    parse: (raw) => terminalParamsSchema.parse(raw),
    stringify: (params) => params,
  },
  component: TerminalRoutePage,
  errorComponent: TerminalRouteError,
});
