/** Prediction 读 runtime 的装配门；与六个 HL context 同形（deps → runtime）。 */

import { createBrowserPredictionRuntime } from "./createBrowserPredictionRuntime";
import type { PredictionRuntime } from "./predictionRuntime";

export interface PredictionRuntimeDeps {
  /**
   * 测试 adapter seam；生产调用方不传，用 context 内封装的 browser implementation。
   *
   * prediction 走 Polymarket 基建、不吃任何 HL adapter，故它的「依赖」只有这一只工厂——
   * 兄弟 context 那份 `{ infoClient, network, … }` 在这里没有对应物。
   */
  readonly createRuntime?: (() => PredictionRuntime) | undefined;
}

export function createPredictionRuntime(deps: PredictionRuntimeDeps = {}): PredictionRuntime {
  return (deps.createRuntime ?? createBrowserPredictionRuntime)();
}
