/**
 * 跨 Worker RPC 的调用方适配（ADR-0317 §4，SIG-56）：每次调用补上 `currentTraceCarrier()`，还原成端口形状。bot 代码只经这里调对端，
 * 不直接碰 binding。
 *
 * server 与 strategy 走契约门（ADR-0319）：`@sigla/users/contract` 的 `sessionRpcContract`、`@sigla/strategy/contract` 的
 * `strategyRpcContract` 派生客户端，入参是对象、出参按完整 schema 宽松解析（对端先发多一个字段，这里剥掉不拒）。交易执行环境
 *（`EXECUTION`）仍是端口加末位 `TraceCarrier`（`tracedClient`）。
 */
import { createRpcClient } from "@sigla/contract-kit";
import type { RpcArity } from "@sigla/observability";
import { currentTraceCarrier, tracedClient } from "@sigla/observability/cloudflare";
import { strategyRpcContract } from "@sigla/strategy/contract";
import type { StrategyRpcPort } from "@sigla/strategy/server";
import type { TradeExecutionPort } from "@sigla/trade-execution/server";
import { sessionRpcContract } from "@sigla/users/contract";

import type { Env, ServerRpcPort } from "../bindings";

/** apps/server 的 `SessionRpc`（端口形状）。 */
export function serverRpc(env: Pick<Env, "SERVER">): ServerRpcPort {
  const rpc = createRpcClient(env.SERVER, sessionRpcContract, { trace: currentTraceCarrier });
  return {
    verifySession: (bearer) => rpc.verifySession({ bearer }),
    verifySessionReference: (userId, sessionId) =>
      rpc.verifySessionReference({ userId, sessionId }),
    activeBotPushSubscriptions: (userId) => rpc.activeBotPushSubscriptions({ userId }),
    claimStarterAllowance: (userId, requestId, amountOverrideUsd) =>
      rpc.claimStarterAllowance({ userId, requestId, amountOverrideUsd }),
    claimStarterDepositBonus: (userId, requestId) =>
      rpc.claimStarterDepositBonus({ userId, requestId }),
    readTraderLeaderboard: (query) => rpc.readTraderLeaderboard(query),
  };
}

/** apps/strategy 的 `StrategyRpc`（端口形状）。 */
export function strategyRpc(env: Pick<Env, "STRATEGY">): StrategyRpcPort {
  return createRpcClient(env.STRATEGY, strategyRpcContract, { trace: currentTraceCarrier });
}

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

/** apps/execution 的 `TradeExecutionRpc`（端口形状，ADR-0320 §2 D3）：写意图、就绪、审批对账、Routine 交易授权。 */
export function executionRpc(env: Pick<Env, "EXECUTION">): TradeExecutionPort {
  return tracedClient<TradeExecutionPort>(env.EXECUTION, EXECUTION_ARITY);
}
