/**
 * 最低客户端版本闸（ADR-0319 §6，SIG-81）：中间件在 `@sigla/client-version/hono`，这里只列 server 的豁免表。
 * 豁免只给「不是带版本的第一方客户端」的请求：发布 / 部署探针、浏览器原生请求（CSP 上报、`<img>` 直读）、内部运营台与
 * 第三方 webhook、边缘共享缓存的匿名公开读端（客户端对它们不带头，见 `installClientVersionTransport`）。
 */
import { clientVersionGate, type ClientVersionExemption } from "@sigla/client-version/hono";
import { PUBLIC_READ_PATH_PREFIXES } from "@sigla/observability";

export const SERVER_CLIENT_VERSION_EXEMPTIONS: readonly ClientVersionExemption[] = [
  { path: "/version", reason: "发布确认探针（ADR-0318 §4.2），发布管线轮询" },
  { path: "/api/ping/v1", reason: "部署平价探针（ADR-0070 D4），curl 打" },
  { path: "/api/csp-report/v1", reason: "浏览器原生 CSP 上报，设不了头" },
  { path: "/api/csp-report/v1/", reason: "同上（带尾斜杠）" },
  {
    path: "/api/ops/v1/",
    reason: "运营台内部 SPA（自建会话，ADR-0369）与 Sentry 告警 webhook（第三方回调）",
  },
  {
    path: "/api/social/v1/groups/*/media/",
    reason: "群图片签名 URL，`<img>` 直读（浏览器原生请求，公开缓存）",
  },
  { path: "/api/user/v1/media/", reason: "本地头像读兜底，`<img>` 直读（仅 SIGLA_ENV=local）" },
  ...PUBLIC_READ_PATH_PREFIXES.map((path) => ({
    path,
    reason: "匿名公开读端：边缘按 URL 共享缓存，客户端不带头免预检（ADR-0084 D5）",
  })),
];

export const clientVersionMiddleware = clientVersionGate({
  exempt: SERVER_CLIENT_VERSION_EXEMPTIONS,
});
