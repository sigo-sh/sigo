import {
  liveCloidOf,
  liveWriteKeyOf,
  type LiveTradingGateway,
  type LiveWriteOutcome,
  type LiveWriteRequest,
} from "@sigla/strategy/server";
import type { TradeExecutionPort } from "@sigla/trade-execution/server";

/**
 * 实盘写端口的真适配器（SIGLA-2041，SIG-90 改连交易执行环境）：经 service binding 调 apps/execution 的命名入口 `TradeExecutionRpc`
 *（契约 docs/strategy/m2-bot-seam.md §2）。
 *
 * - `submit` = 写意图（`strategy_deployment` 来源，幂等键 = 请求的 `key` 派生）：执行环境先过实盘部署名册闸，再走写管线。
 * - `readiness` 原样转；RPC 失败照常抛给调用方（启动预检记 `bot_unavailable`，到期判断按读不到处理）。
 * - `submit` 断了（RPC 抛错：执行环境发版重启、网络）不能当成没发出去——那边可能已经下了单。执行环境按（部署, 幂等键）认重发，所以
 *   原样重发一次是安全的；还是断着就回结果不明，cloid 由同一份规则自己算出来，部署暂停后按它查单（SIGLA-2049）。
 * - `retireDeployment` / `grantLiveStart`：实盘名册的退役与手机会话直开的授权（SIG-90）；`deploymentOfGrant`：授权已绑的部署（开部署幂等，SIG-47）。
 */
export function createExecutionLiveTradingGateway(
  execution: TradeExecutionPort,
): LiveTradingGateway {
  return {
    // 顺带报的实盘部署数原样带给执行环境（SIGLA-2152）
    readiness: (owner, report) =>
      execution.readiness(owner, { venue: "hl", ...(report === undefined ? {} : { report }) }),
    async submit(owner: string, request: LiveWriteRequest): Promise<LiveWriteOutcome> {
      const intent = {
        venue: "hl",
        request,
        origin: {
          type: "strategy_deployment",
          deploymentId: request.deploymentId,
          writeKey: liveWriteKeyOf(request.key),
        },
      } as const;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const outcome = await execution.request(owner, intent);
          return outcome.status === "strategy"
            ? outcome.outcome
            : { status: "denied", reasons: ["invalid_request"] };
        } catch (error) {
          // 重发同一个键（幂等），第二次再断就收口成结果不明。日志只记事件名与错误类名（spec §9）
          console.error(
            JSON.stringify({
              event: "execution_write_rpc_failed",
              attempt,
              error: error instanceof Error ? error.name : "unknown",
            }),
          );
        }
      }
      return {
        status: "unknown",
        cloid: await liveCloidOf(request.deploymentId, liveWriteKeyOf(request.key)),
      };
    },
    async retireDeployment(owner, deploymentId, grantId) {
      await execution.retireDeployment(
        owner,
        { deploymentId, ...(grantId === undefined ? {} : { grantId }) },
        grantId === undefined ? "stopped" : "start_failed",
      );
    },
    deploymentOfGrant: async (owner, grantId) =>
      (await execution.liveDeploymentOfGrant(owner, grantId)).deploymentId,
    grantLiveStart: (owner, start) =>
      execution.grantLiveDeployment(owner, {
        venue: "hl",
        coin: start.coin,
        scriptVersion: start.scriptVersion,
      }),
  };
}
