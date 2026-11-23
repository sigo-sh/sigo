import { createRuntimeProvider } from "@sigla/runtime-registry";

import { createPredictionRuntime } from "./createPredictionRuntime";
import { predictionRuntimeSlot } from "./predictionRuntimeSlot";

/**
 * 只喂 prediction 一个 slot 的单点注入门（测试与局部装配用）。
 * 生产壳一把喂满所有 context，走 `RuntimeRegistryProvider` + `bindRuntimes`，不逐个套这层。
 */
export const PredictionRuntimeProvider = createRuntimeProvider(
  predictionRuntimeSlot,
  createPredictionRuntime,
);
