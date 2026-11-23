// 沙箱里的引擎入口：打包成 Dynamic Worker 的 `engine.js`（`scripts/build-sandbox.mjs`），在屏蔽层之前求值。
// 只做一件事：把版本模块的默认导出（转译产物）接上引擎核心。整段回测、模拟部署启动时的预热各一次 RPC 跑完（loader 的每次
// RPC 都算一个子请求，不能按根调用，FINDINGS §4）；模拟部署每根收盘推进一步是一次 RPC（SIGLA-1877）。引擎核心本身在
// `@sigla/strategy/server`，换沙箱实现只换这层外壳（ADR-0227 第 6 条）。
import {
  bindCompiledScript,
  locateCompiledError,
  runBacktestEngine,
  stepEngine,
  warmupEngine,
  type BacktestOutcome,
  type SandboxBacktestInput,
  type SandboxStepInput,
  type SandboxWarmupInput,
  type StepOutcome,
  type WarmupOutcome,
} from "@sigla/strategy/server";

import { versionModuleName } from "../moduleNames";

type Compiled = (...globals: unknown[]) => void;

function scriptOf(compiled: Compiled, versionId: string) {
  const fileName = versionModuleName(versionId);
  return {
    script: bindCompiledScript(compiled),
    locateError: (error: unknown) => locateCompiledError(error, fileName),
  };
}

export function backtest(
  compiled: Compiled,
  versionId: string,
  input: SandboxBacktestInput,
): BacktestOutcome {
  return runBacktestEngine({ ...input, ...scriptOf(compiled, versionId) });
}

export function warmup(
  compiled: Compiled,
  versionId: string,
  input: SandboxWarmupInput,
): WarmupOutcome {
  return warmupEngine({ ...input, ...scriptOf(compiled, versionId) });
}

export function step(compiled: Compiled, versionId: string, input: SandboxStepInput): StepOutcome {
  return stepEngine({ ...input, ...scriptOf(compiled, versionId) });
}
