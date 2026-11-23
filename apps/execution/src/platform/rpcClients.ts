/**
 * 跨 Worker RPC 的调用方适配（ADR-0317 §4）：每次调用补上 `currentTraceCarrier()`，还原成端口形状。本壳只经这里调 server。
 * `SERVER` 走契约门（ADR-0319，SIG-73）：`@sigla/users/contract` 的 `sessionRpcContract` 派生客户端，入参是对象、出参宽松解析。
 */
import { createRpcClient } from "@sigla/contract-kit";
import { currentTraceCarrier } from "@sigla/observability/cloudflare";
import { sessionRpcContract } from "@sigla/users/contract";

import type { Env, ServerRpcPort } from "../bindings";

export function serverRpc(env: Pick<Env, "SERVER">): ServerRpcPort {
  const rpc = createRpcClient(env.SERVER, sessionRpcContract, { trace: currentTraceCarrier });
  return {
    verifySession: (bearer) => rpc.verifySession({ bearer }),
    verifySessionReference: (userId, sessionId) =>
      rpc.verifySessionReference({ userId, sessionId }),
  };
}
