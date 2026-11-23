// 所有者状态的三个写动作（SIGLA-1664）：停用 / 恢复 / 删除全部 Bot 数据。token 不进 key、每次现从 Keychain 取（同 `useBotQuota`）。
// 成功后所有者摘要以 `/me` 为准：重拉它（Bot tab 与设置页同读），Routine 的「下一次」随状态变，一并刷；删除后整组 bot 缓存作废。
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import {
  BotOwnerError,
  deleteBotData,
  resumeBotOwner,
  stopBotOwner,
} from "../../infrastructure/client/botOwnerApi";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useBotRuntime } from "../providers/botRuntimeSlot";

type Session = BotOwnerSession | null | undefined;

function run<T>(
  runtime: BotRuntime,
  session: Session,
  call: (origin: string, accessToken: string) => Promise<T>,
) {
  return withOwnerSession(runtime, session, {
    run: call,
    error: (kind) => new BotOwnerError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof BotOwnerError && error.failure === "session_invalid",
  });
}

/** apps/bot 的全部缓存（各面 queryKey 都以 `bot-` 起头）。 */
function invalidateBotQueries(client: QueryClient) {
  return client.invalidateQueries({
    predicate: (query) => String(query.queryKey[0]).startsWith("bot-"),
  });
}

export function useStopBotOwner(session: Session) {
  const runtime = useBotRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => run(runtime, session, stopBotOwner),
    onSettled: () => invalidateBotQueries(client),
  });
}

export function useResumeBotOwner(session: Session) {
  const runtime = useBotRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => run(runtime, session, resumeBotOwner),
    onSettled: () => invalidateBotQueries(client),
  });
}

export function useDeleteBotData(session: Session) {
  const runtime = useBotRuntime();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => run(runtime, session, deleteBotData),
    onSettled: () => invalidateBotQueries(client),
  });
}
