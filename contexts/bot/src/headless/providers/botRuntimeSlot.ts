import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { BotRuntime } from "../../infrastructure/client/botRuntime";
import { withThreadCleanup } from "../thread/threadStore";

/** 壳注入 Bot 平台差异的 slot（label 与 `MobileRuntimeProvider` 的 deps 键同名 `bot`）。 */
export const botRuntimeSlot = createRuntimeSlot<BotRuntime>("bot");

/** 注入的 runtime，`settleRejectedSession` 包了一层「会话被拒即清线程副本」（ADR-0230 §4，见 `withThreadCleanup`）。 */
export function useBotRuntime(): BotRuntime {
  return withThreadCleanup(useRuntime(botRuntimeSlot));
}
