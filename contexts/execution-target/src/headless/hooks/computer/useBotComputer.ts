// Bot 设置「云电脑」区的数据（SIGLA-2206，规格 §9.5）：状态 + 最近一次重置（`GET /computer`），重置（`POST /computer/reset`）。
// token 不进 queryKey，每次请求现从壳的安全存储取（同 `useBotUsage`）；重置成功后重拉视图，最近一次重置就地更新。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import {
  BotComputerError,
  fetchComputerSettings,
  resetComputer,
} from "../../../infrastructure/client/botComputerApi";
import type {
  ExecutionTargetRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/executionTargetRuntime";
import { withOwnerSession } from "../../../infrastructure/client/ownerSession";
import { useExecutionTargetRuntime } from "../../providers/executionTargetRuntimeSlot";
import { ownerKey } from "../ownerKey";

type Session = OwnerSessionRef | null | undefined;

function computerKey(runtime: ExecutionTargetRuntime, network: Network, session: Session) {
  return ["bot-computer", ...ownerKey(runtime, network, session)] as const;
}

/** 云电脑设置视图：状态（运行中 / 待机 / 没有电脑）+ 最近一次重置。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBotComputer(session: Session, demand: MarketDataDemand) {
  const runtime = useExecutionTargetRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: computerKey(runtime, network, session),
    queryFn: () =>
      withOwnerSession(runtime, session, {
        run: fetchComputerSettings,
        error: (kind) =>
          new BotComputerError(kind === "session_invalid" ? "session_invalid" : "unknown"),
        isSessionInvalid: (error) =>
          error instanceof BotComputerError && error.failure === "session_invalid",
      }),
    enabled: session != null && demand.data,
  });
}

/** 重置云电脑（二次确认在调用方）：成功后重拉设置视图。 */
export function useResetComputer(session: Session) {
  const runtime = useExecutionTargetRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      withOwnerSession(runtime, session, {
        run: resetComputer,
        error: (kind) =>
          new BotComputerError(kind === "session_invalid" ? "session_invalid" : "unknown"),
        isSessionInvalid: (error) =>
          error instanceof BotComputerError && error.failure === "session_invalid",
      }),
    onSettled: () =>
      client.invalidateQueries({
        predicate: (query) => String(query.queryKey[0]) === "bot-computer",
      }),
  });
}
