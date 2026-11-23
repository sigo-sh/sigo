// 所有者级暂停 / 恢复的读写句柄（设置重构 v2，SIGLA-2072）：Bot 设置页状态卡与 Bot 列表的暂停横幅共用同一份。
// 状态以 `/me` 为准（`useBotAccess`，与 Bot tab 同一份）；写动作成功后由 hook 重拉它。
// 「暂停」= 所有者状态非 active（stopped 或 dormant），恢复可能被「开着的 Routine 太多」挡住（`limit`）。
import { useBotAccess, useResumeBotOwner, useStopBotOwner, type BotAccess } from "@sigla/bot";
import { BotOwnerError } from "@sigla/bot/shell";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";

type OkAccess = Extract<BotAccess, { status: "ok" }>;

export interface BotOwnerPause {
  /** 还没读到所有者状态（或读失败 / 会话失效）：调用方不渲染。 */
  readonly access: OkAccess | undefined;
  readonly paused: boolean;
  readonly busy: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  /** 恢复被「开着的 Routine 超限」挡住时，要先关掉的个数。 */
  readonly mustDisable: number | null;
  /** 暂停 / 恢复请求本身失败（不含超限）。 */
  readonly failed: boolean;
}

export function useBotOwnerPause(
  session: UserSessionMetadata | null | undefined,
  demand: MarketDataDemand,
): BotOwnerPause {
  const raw = useBotAccess(session, demand);
  const stop = useStopBotOwner(session);
  const resume = useResumeBotOwner(session);
  const access = raw === undefined || raw === "error" || raw.status !== "ok" ? undefined : raw;
  const mustDisable =
    resume.error instanceof BotOwnerError && resume.error.failure === "active_routine_limit"
      ? resume.error.mustDisable
      : null;
  return {
    access,
    paused: access !== undefined && access.ownerStatus !== "active",
    busy: stop.isPending || resume.isPending,
    pause: () => stop.mutate(),
    resume: () => resume.mutate(),
    mustDisable,
    failed: (stop.error ?? resume.error) != null && mustDisable === null,
  };
}
