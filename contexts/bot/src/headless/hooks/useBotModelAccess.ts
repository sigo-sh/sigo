// 模型接入方式 + 平台额度用量（SIGLA-1945，ADR-0239）。token 不进 queryKey，每次请求现从会话取（同 `useBotQuota`）。
// 显式切换方式（SIGLA-1948）：`useSetBotModelAccess`，凭证不动。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ModelAccessMode } from "@sigla/agent-tooling";
import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import {
  BotModelAccessError,
  fetchBotModelAccess,
  putBotModelAccess,
} from "../../infrastructure/client/botModelAccessApi";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useBotRuntime } from "../providers/botRuntimeSlot";

type Session = BotOwnerSession | null | undefined;

function botModelAccessKey(runtime: BotRuntime, network: Network, session: Session) {
  return [
    "bot-model-access",
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

function withModelAccess<T>(
  runtime: BotRuntime,
  session: Session,
  run: (origin: string, accessToken: string) => Promise<T>,
): Promise<T> {
  return withOwnerSession(runtime, session, {
    run,
    error: (kind) =>
      new BotModelAccessError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof BotModelAccessError && error.failure === "session_invalid",
  });
}

/**
 * 托管熔断期间的重读间隔：熔断标记由 bot 的 cron 每 5 分钟判一次、DO 侧 ≤ 60 s 生效，1 分钟一读足够让 busy 卡在解除后及时消失。
 */
const HOSTED_BUSY_REFETCH_MS = 60_000;

/**
 * 线程内额度提示 / 耗尽卡 / 熔断卡的数据源。每轮聊完额度都可能变：壳在一轮收尾时按前缀 `["bot-model-access"]` 失效；
 * 托管熔断中（`hostedUnavailable`）每分钟重读一次，解除即解锁输入栏（SIGLA-1951）；屏失焦 / 进后台不拉（ADR-0130）。
 */
export function useBotModelAccess(session: Session, demand: MarketDataDemand) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: botModelAccessKey(runtime, network, session),
    queryFn: () => withModelAccess(runtime, session, fetchBotModelAccess),
    enabled: session != null && demand.data,
    // 只托管模式轮询：熔断是平台事实、BYOK 也会下发，但 BYOK 不受影响
    refetchInterval: (query) =>
      query.state.data?.mode === "hosted" && query.state.data.hostedUnavailable
        ? HOSTED_BUSY_REFETCH_MS
        : false,
  });
}

/**
 * 切换模型接入方式（设置页开关 / 失效卡「Stop using my key」）。成功即写回 `bot-model-access`，并刷新 `bot-access`
 *（`/me` 的接入方式与凭证状态驱动 Bot 首页 / 列表的失效标注）。
 */
export function useSetBotModelAccess(session: Session) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mode: ModelAccessMode) =>
      withModelAccess(runtime, session, (origin, accessToken) =>
        putBotModelAccess(origin, accessToken, mode),
      ),
    onSuccess: async (view) => {
      queryClient.setQueryData(botModelAccessKey(runtime, network, session), view);
      await queryClient.invalidateQueries({ queryKey: ["bot-access"] });
    },
  });
}
