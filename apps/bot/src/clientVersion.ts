/**
 * 最低客户端版本闸（ADR-0319 §6，SIG-81）：中间件在 `@sigla/client-version/hono`，这里只列 bot 的豁免表。
 * 豁免只给「不是带版本的第一方客户端」的请求：发布探针、系统浏览器顶层打开的 OAuth 回调 / Drive Picker 页（及其页内请求）、
 * Telegram webhook（第三方回调）、凭 Worker secret 的内部运维入口。Routine 入站 webhook 在 hooks 主机名，不进本 app。
 */
import { BOT_API_BASE } from "@sigla/bot/contract";
import { clientVersionGate, type ClientVersionExemption } from "@sigla/client-version/hono";

export const BOT_CLIENT_VERSION_EXEMPTIONS: readonly ClientVersionExemption[] = [
  { path: "/version", reason: "发布确认探针（ADR-0318 §4.2），发布管线轮询" },
  {
    path: `${BOT_API_BASE}/connect/`,
    reason:
      "OAuth 回调 / 完成页与 Drive Picker 页：系统浏览器顶层打开，页内请求由 Worker 自己的页面发出",
  },
  {
    // CIMD 文档（`/v1/oauth/client-metadata.json`）：远端 MCP 授权服务器（Notion）服务端直接 GET 来校验 client_id，不是带版本的第一方客户端。
    path: `${BOT_API_BASE}/oauth/`,
    reason: "远端 MCP 的 Client ID Metadata Document：第三方授权服务器服务端直接读取",
  },
  { path: `${BOT_API_BASE}/telegram/webhook`, reason: "Telegram 服务器推 update（第三方回调）" },
  {
    path: `${BOT_API_BASE}/internal/`,
    reason: "冷归档实测 / 云电脑封禁的运维入口（Worker secret Bearer，curl 打）",
  },
];

export const clientVersionMiddleware = clientVersionGate({ exempt: BOT_CLIENT_VERSION_EXEMPTIONS });
