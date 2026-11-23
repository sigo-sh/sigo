// 今日配额余量（SIGLA-1663）。token 不进 queryKey，每次请求现从 Keychain 取（同 `useBotProfile`）。
import { useQuery } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import { BotQuotaError, fetchBotQuota } from "../../infrastructure/client/botQuotaApi";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useBotRuntime } from "../providers/botRuntimeSlot";

type Session = BotOwnerSession | null | undefined;

function quotaKey(runtime: BotRuntime, network: Network, session: Session) {
  return [
    "bot-quota",
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

/** Bot 设置页的今日检索 / 推送余量。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBotQuota(session: Session, demand: MarketDataDemand) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: quotaKey(runtime, network, session),
    queryFn: () =>
      withOwnerSession(runtime, session, {
        run: fetchBotQuota,
        error: (kind) =>
          new BotQuotaError(kind === "session_invalid" ? "session_invalid" : "unknown"),
        isSessionInvalid: (error) =>
          error instanceof BotQuotaError && error.failure === "session_invalid",
      }),
    enabled: session != null && demand.data,
  });
}
