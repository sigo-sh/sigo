import { createRuntimeProvider } from "@sigla/runtime-registry";

import type { StrategyRuntime } from "../../infrastructure/client/strategyRuntime";
import { strategyRuntimeSlot } from "./strategyRuntimeSlot";

/**
 * 只喂 strategy 一个 slot 的单点注入门（测试与局部装配用，同 Bot 的 `BotRuntimeProvider`）。生产壳一把喂满所有 context，
 * 走 `RuntimeRegistryProvider` + `bindRuntimes`。
 */
export const StrategyRuntimeProvider = createRuntimeProvider(
  strategyRuntimeSlot,
  (runtime: StrategyRuntime) => runtime,
);
