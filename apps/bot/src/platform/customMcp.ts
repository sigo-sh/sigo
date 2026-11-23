import { connectorLogLine } from "@sigla/connectors/server";

import type { Env } from "../bindings";

const LOOPBACK_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/;

/**
 * 自加 MCP 的本机替身 origin（SIGLA-2405）：只在 `SIGLA_ENV = local` 且值是回环 origin 时认；部署环境带了即忽略并记一条日志——生产里的
 * 自加 MCP URL 永远只收 https 公网域名（ADR-0293 §2），这里是唯一的本地后门，部署环境不存在。
 */
export function readCustomMcpDevLoopbackOrigin(env: Env): string | undefined {
  const value = env.CUSTOM_MCP_DEV_LOOPBACK_ORIGIN;
  if (value === undefined || value === "") return undefined;
  if (env.SIGLA_ENV !== "local" || !LOOPBACK_ORIGIN.test(value)) {
    console.error(connectorLogLine("custom_mcp_dev_override_ignored", { reason: env.SIGLA_ENV }));
    return undefined;
  }
  return value;
}
