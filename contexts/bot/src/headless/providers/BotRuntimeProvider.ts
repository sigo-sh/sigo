import { createRuntimeProvider } from "@sigla/runtime-registry";

import type { BotRuntime } from "../../infrastructure/client/botRuntime";
import { botRuntimeSlot } from "./botRuntimeSlot";

/**
 * 只喂 bot 一个 slot 的单点注入门（测试与局部装配用）。生产壳一把喂满所有 context，
 * 走 `RuntimeRegistryProvider` + `bindRuntimes`。
 */
export const BotRuntimeProvider = createRuntimeProvider(
  botRuntimeSlot,
  (runtime: BotRuntime) => runtime,
);
