import ky from "ky";

import { createContractClient } from "@sigla/contract-kit/client";

import { listDeviceSessionsEndpoint } from "../../contract";

/**
 * 已迁到契约门的用户 API 端点（ADR-0319 §2，SIG-73 起逐条迁）：调用函数与类型由 `@sigla/users/contract` 的描述符派生，
 * 响应按 schema 宽松解析。错误仍经 `mapUserApiError` 归一（不合契约 → `malformed`）。
 */
const USER_CONTRACT_ENDPOINTS = { listDeviceSessions: listDeviceSessionsEndpoint } as const;

export function createUserContractClient(
  origin: string,
  options: { readonly timeoutMs: number; readonly fetch?: typeof globalThis.fetch | undefined },
) {
  const http = ky.create({
    timeout: options.timeoutMs,
    retry: 0,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  return createContractClient(http, USER_CONTRACT_ENDPOINTS, { baseUrl: origin });
}

export function bearerHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}
