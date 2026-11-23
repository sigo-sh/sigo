/**
 * 最低客户端版本闸（ADR-0319 §6，SIG-81）：中间件在 `@sigla/client-version/hono`，这里只列 strategy 的豁免表——只有发布探针；
 * strategy 没有第三方回调，其余全部是带版本的第一方客户端请求。
 */
import { clientVersionGate, type ClientVersionExemption } from "@sigla/client-version/hono";

export const STRATEGY_CLIENT_VERSION_EXEMPTIONS: readonly ClientVersionExemption[] = [
  { path: "/version", reason: "发布确认探针（ADR-0318 §4.2），发布管线轮询" },
];

export const clientVersionMiddleware = clientVersionGate({
  exempt: STRATEGY_CLIENT_VERSION_EXEMPTIONS,
});
