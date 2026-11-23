// 所有者画像的读写（SIGLA-1658）。token 不进 queryKey，每次请求现从 Keychain 取（同 `useBotCredentials`）。
// bot 的确认卡也写同一份画像（`chat/useBots` 的答复回执按 `bot-profile` 前缀让它失效）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import {
  BotProfileError,
  createBotProfileApi,
  type BotProfileApi,
} from "../../infrastructure/client/botProfileApi";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useBotRuntime } from "../providers/botRuntimeSlot";

type Session = BotOwnerSession | null | undefined;

function profileKey(runtime: BotRuntime, network: Network, session: Session) {
  return [
    "bot-profile",
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

function withApi<T>(
  runtime: BotRuntime,
  session: Session,
  run: (api: BotProfileApi) => Promise<T>,
): Promise<T> {
  return withOwnerSession(runtime, session, {
    run: (origin, accessToken) => run(createBotProfileApi(origin, accessToken)),
    error: (kind) =>
      new BotProfileError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof BotProfileError && error.failure === "session_invalid",
  });
}

/** 画像：在效条目（按 `updated_at` 先后）+ 已用 %。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBotProfile(session: Session, demand: MarketDataDemand) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: profileKey(runtime, network, session),
    queryFn: () => withApi(runtime, session, (api) => api.list()),
    enabled: session != null && demand.data,
  });
}

function useProfileWrite<TInput, TOutput>(
  session: Session,
  write: (api: BotProfileApi, input: TInput) => Promise<TOutput>,
) {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => withApi(runtime, session, (api) => write(api, input)),
    // bot 的确认卡也在写同一份画像：回执之后整表重拉，不在本地拼列表
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: profileKey(runtime, network, session) }),
  });
}

export function useAddProfileEntry(session: Session) {
  return useProfileWrite(session, (api, body: string) => api.add(body));
}

export function useUpdateProfileEntry(session: Session) {
  return useProfileWrite(
    session,
    (api, input: { readonly entryId: string; readonly body: string }) =>
      api.update(input.entryId, input.body),
  );
}

export function useDeleteProfileEntry(session: Session) {
  return useProfileWrite(session, (api, entryId: string) => api.remove(entryId));
}

/** 撤销 bot 的一次画像写入（记忆行的 Undo，SIGLA-2022）：传那张审批的 id。线程里的记忆行随回执推送变成「已撤销」。 */
export function useUndoProfileEntry(session: Session) {
  return useProfileWrite(session, (api, approvalId: string) => api.undo(approvalId));
}
