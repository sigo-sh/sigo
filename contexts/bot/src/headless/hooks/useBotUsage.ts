// 用量页数据（SIGLA-1665）。token 不进 queryKey，每次请求现从 Keychain 取（同 `useBotQuota`）。
import { useQuery } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { BotUsageError, fetchBotUsage } from "../../infrastructure/client/botUsageApi";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useBotRuntime } from "../providers/botRuntimeSlot";

type Session = BotOwnerSession | null | undefined;

function usageKey(runtime: BotRuntime, network: Network, session: Session) {
  return [
    "bot-usage",
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

/** 近 7 日按日 × bot 的用量。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBotUsage(session: Session, demand: MarketDataDemand) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: usageKey(runtime, network, session),
    queryFn: () =>
      withOwnerSession(runtime, session, {
        run: fetchBotUsage,
        error: (kind) =>
          new BotUsageError(kind === "session_invalid" ? "session_invalid" : "unknown"),
        isSessionInvalid: (error) =>
          error instanceof BotUsageError && error.failure === "session_invalid",
      }),
    enabled: session != null && demand.data,
  });
}
