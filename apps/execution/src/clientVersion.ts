/**
 * 最低客户端版本闸（ADR-0319 §6，SIG-81）：中间件在 `@sigla/client-version/hono`，这里只列 execution 的豁免表。
 * 本 Worker 的路由全是第一方客户端端点（委托 / 交易策略 / 审批 / 实盘部署 / Routine 授权），没有第三方回调与内部运维入口，
 * 只豁免发布探针。bot / strategy 经 service binding 走 `TradeExecutionRpc`，不经 HTTP，不过本闸。
 */
import { clientVersionGate, type ClientVersionExemption } from "@sigla/client-version/hono";

export const EXECUTION_CLIENT_VERSION_EXEMPTIONS: readonly ClientVersionExemption[] = [
  { path: "/version", reason: "发布确认探针（ADR-0318 §4.2），发布管线轮询" },
];

export const clientVersionMiddleware = clientVersionGate({
  exempt: EXECUTION_CLIENT_VERSION_EXEMPTIONS,
});
