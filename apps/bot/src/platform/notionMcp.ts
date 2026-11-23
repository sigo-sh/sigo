import {
  connectorLogLine,
  NOTION_MCP_ISSUER,
  NOTION_MCP_SERVER_URL,
  resolveMcpEndpoints,
  type McpConnectorConfig,
} from "@sigla/connectors/server";

import type { Env } from "../bindings";

/**
 * Notion 远端 MCP 在本环境的接入点（SIGLA-2399）：生产缺省不开放（`NOTION_MCP_ENABLED = "1"` 才开，冻结哈希要先在 staging 真连核对），
 * 其余环境缺省开放。端点覆盖 `NOTION_MCP_BASE_URL` 只认 `SIGLA_ENV = local` 下的本机回环（本地替身），部署环境带了覆盖即视为配置错
 *（记一条日志、按未配置处理），不会改打非 Notion 的主机。每次现读、不缓存。
 */
export function readNotionMcpConfig(env: Env): McpConnectorConfig | null {
  if (env.SIGLA_ENV === "production" && env.NOTION_MCP_ENABLED !== "1") return null;
  try {
    const resolved = resolveMcpEndpoints({
      siglaEnv: env.SIGLA_ENV,
      overrideBaseUrl: env.NOTION_MCP_BASE_URL,
      serverUrl: NOTION_MCP_SERVER_URL,
      issuer: NOTION_MCP_ISSUER,
    });
    return {
      serverUrl: resolved.serverUrl,
      issuer: resolved.issuer,
      ...(resolved.devLoopbackOrigin === undefined
        ? {}
        : { devLoopbackOrigin: resolved.devLoopbackOrigin }),
    };
  } catch {
    console.error(connectorLogLine("notion_mcp_config_invalid", { connector: "notion" }));
    return null;
  }
}
