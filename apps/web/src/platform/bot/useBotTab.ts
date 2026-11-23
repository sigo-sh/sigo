// Bot 页的入口判定（SIGLA-1815）：会话 + `/me` → `resolveBotTabState` 的八态之一，与 mobile 同一份状态机。
import {
  useBotAccessResult,
  useRetryBotAccess,
  type BotOwnerSession,
  type BotTabState,
} from "@sigla/bot";
import { resolveBotTabState } from "@sigla/bot/shell";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { useBotOwnerSession } from "./useBotOwnerSession";

export interface BotTab {
  readonly state: BotTabState;
  /** 仅 `state.kind` 为 `chat` 时非空——取数 hook 用它做 gate。 */
  readonly session: BotOwnerSession | null;
  /** 原始会话（含恢复中 undefined），给只需要身份的消费方。 */
  readonly rawSession: BotOwnerSession | null | undefined;
  readonly retry: () => void;
  /** `accessError` 态的原始失败，只给 DEV 诊断（`BotAccessDevDiagnosis`）归类；其余态为 null。 */
  readonly accessFailure: unknown;
}

export function useBotTab(demand: MarketDataDemand): BotTab {
  const { session: rawSession } = useBotOwnerSession();
  const { access, failure: accessFailure, localReady } = useBotAccessResult(rawSession, demand);
  const retry = useRetryBotAccess();
  const state = resolveBotTabState({
    identity: rawSession === undefined ? "pending" : rawSession === null ? "guest" : "account",
    nativeLoginAvailability: "ready",
    session: rawSession,
    // web 的 session-error 投影成未登录，且联网 / 回前台自动重试（pairedUserSession），走不到这里
    sessionFailed: false,
    access,
    localReady,
  });
  const usable = state.kind === "chat";
  return { state, session: usable ? (rawSession ?? null) : null, rawSession, retry, accessFailure };
}
