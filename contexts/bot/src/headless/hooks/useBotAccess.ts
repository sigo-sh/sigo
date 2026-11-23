// Bot tab 的服务端进入判定（`GET /me`）。queryKey 带网络 + 钱包 + user_id + 会话版本：切账户各读各的、不串身份，
// 同一用户重新登录后 revision 变化 ⇒ 不会读到上一份会话留下的 401 结果。token 不进 key——queryFn 现从安全存储取。
// 屏失焦 / 进后台不拉（ADR-0130 demand 闸）。
// 全局暂停可能在 App 存活期间被维护人改动，故沿用壳级默认（聚焦重拉），不放宽 staleTime。
// 401 ⇒ 只结束发起这次请求的那条会话（旧 401 不动新会话），界面回到「使用当前钱包继续」（无 refresh，ADR-0189）。
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { fetchBotAccess, type BotAccess } from "../../infrastructure/client/botAccessApi";
import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import { rememberBotAccess, useBotHomeHydrated } from "./botHomeSnapshot";
import { botAccessKey } from "./botKeys";

export function useBotAccess(
  session: BotOwnerSession | null | undefined,
  demand: MarketDataDemand,
): BotAccess | "error" | undefined {
  return useBotAccessResult(session, demand).access;
}

/** `access === "error"` 时带原始失败（ky HTTPError / fetch TypeError …），给壳的 DEV 诊断归类（SIGLA-1844）。 */
export type BotAccessResult = (
  | { readonly access: BotAccess | undefined; readonly failure: null }
  | { readonly access: "error"; readonly failure: unknown }
) & {
  /** [[首页快照]]回灌已结束：`access` 还是 undefined 就真是没快照、等网络（ADR-0240）。 */
  readonly localReady: boolean;
};

/** 同 `useBotAccess`，另带失败原因。 */
export function useBotAccessResult(
  session: BotOwnerSession | null | undefined,
  demand: MarketDataDemand,
): BotAccessResult {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const origin = runtime.botOrigin();
  const localReady = useBotHomeHydrated(session);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- session 是身份容器，不是数据维度
  const query = useQuery({
    queryKey: botAccessKey(runtime, network, session),
    queryFn: async () => {
      if (session == null) throw new Error("Bot access query disabled");
      const credential = await runtime.readOwnerCredential(session);
      // 旧 scope（切身份 / 同钱包重新登录 / 已退出）：这条 queryKey 已不再对应实时身份，直接作废自己。
      if (credential.kind === "stale") return { status: "session_invalid" } satisfies BotAccess;
      if (credential.kind === "missing") {
        // 本机已没有这条会话的凭据（过期 / 已退出 / 被替换）：收口会话后回到登录 CTA。
        await runtime.settleRejectedSession(session);
        return { status: "session_invalid" } satisfies BotAccess;
      }
      const access = await fetchBotAccess(origin, credential.accessToken);
      if (access.status === "session_invalid") await runtime.settleRejectedSession(session);
      rememberBotAccess(runtime, session, access);
      return access;
    },
    enabled: session != null && demand.data && localReady,
  });
  if (query.data !== undefined) return { access: query.data, failure: null, localReady };
  return query.isError
    ? { access: "error", failure: query.error, localReady }
    : { access: undefined, failure: null, localReady };
}

export function useRetryBotAccess(): () => void {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["bot-access"] });
}
