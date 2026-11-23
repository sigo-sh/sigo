// 删 Bot 时的策略（SIGLA-2190）：策略归所有者，删 Bot 不停它们（ADR-0224）。删除确认先拉归属这个 Bot 的策略里在跑的部署，写明「会继续
// 运行」，所有者选一起停止时逐个停：实盘按平仓（同停止实盘的缺省，spec §11.6）、模拟直接停。
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";

import {
  botRunningDeployments,
  type BotRunningDeployment,
  type BotRunningDeployments,
} from "../../application/authoring";
import { useStrategyRuntime } from "../providers/strategyRuntimeSlot";
import {
  callStrategy,
  invalidateAfterDeploymentWrite,
  strategyRootKey,
  type Session,
} from "./strategyQuery";
import { strategiesQuery } from "./useStrategies";

/**
 * `fetchRunning(botId)`：按需拉归属这个 Bot 的策略里在跑的部署连同计数（与 `useStrategies(…, { botId })` 共用缓存）；`stopAll`：逐个
 * 停止，有一个停不了（实盘没平干净、撤单失败）就报错、后面的不再停，交给调用方不删 Bot。停了一部分也要失效重拉，所以在 settled 时失效。
 */
export function useBotDeployments(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const fetchRunning = async (botId: string): Promise<BotRunningDeployments> =>
    botRunningDeployments(
      await queryClient.fetchQuery(strategiesQuery(network, runtime, session, { botId })),
    );
  const stopAll = useMutation({
    mutationFn: async (deployments: readonly BotRunningDeployment[]) => {
      for (const deployment of deployments)
        await callStrategy(runtime, session, (api) =>
          api.stopDeployment(
            deployment.deploymentId,
            deployment.mode === "live" ? "close" : undefined,
          ),
        );
    },
    onSettled: () =>
      invalidateAfterDeploymentWrite(queryClient, strategyRootKey(network, runtime, session)),
  });
  return { fetchRunning, stopAll };
}
