/**
 * 跨 Worker RPC 的调用方适配（ADR-0317 §4，SIG-56）：每次调用补上 `currentTraceCarrier()`，还原成端口形状。strategy 代码只经这里
 * 调对端，不直接碰 binding。
 *
 * `SERVER` 走契约门（ADR-0319，SIG-73）：`@sigla/users/contract` 的 `sessionRpcContract` 派生客户端，入参是对象、出参宽松解析。
 * `EXECUTION`（apps/execution `TradeExecutionRpc`，SIG-90）仍是端口加末位 `TraceCarrier`（`tracedClient`）。
 */
import { createRpcClient } from "@sigla/contract-kit";
import type { RpcArity } from "@sigla/observability";
import { currentTraceCarrier, tracedClient } from "@sigla/observability/cloudflare";
import type { TradeExecutionPort } from "@sigla/trade-execution/server";
import { sessionRpcContract } from "@sigla/users/contract";

import type { Env, ServerRpcPort } from "../bindings";

const EXECUTION_ARITY: RpcArity<TradeExecutionPort> = {
  request: 2,
  readiness: 2,
  approvals: 2,
  routineGrants: 2,
  revokeRoutineGrant: 2,
  proposeLiveDeployment: 2,
  grantLiveDeployment: 2,
  liveDeploymentOfGrant: 2,
  retireDeployment: 3,
};

/** apps/server 的 `SessionRpc`（端口形状）。 */
export function serverRpc(env: Pick<Env, "SERVER">): ServerRpcPort {
  const rpc = createRpcClient(env.SERVER, sessionRpcContract, { trace: currentTraceCarrier });
  return {
    verifySession: (bearer) => rpc.verifySession({ bearer }),
    verifySessionReference: (userId, sessionId) =>
      rpc.verifySessionReference({ userId, sessionId }),
    lastSeenAt: (userId) => rpc.lastSeenAt({ userId }),
  };
}

/** apps/execution 的 `TradeExecutionRpc`（端口形状，ADR-0320 §2 D3，SIG-90）：实盘写意图、就绪、名册退役 / 授权。 */
export function executionRpc(env: Pick<Env, "EXECUTION">): TradeExecutionPort {
  return tracedClient<TradeExecutionPort>(env.EXECUTION, EXECUTION_ARITY);
}
