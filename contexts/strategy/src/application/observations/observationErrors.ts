import type { BacktestError } from "../../domain/engine/backtest";
import { locateInCustomObservation } from "../../domain/structured/customObservationSource";
import type { ScriptSandbox, StrategyRepository } from "../ports";

// 自定义观察点的运行时出错（SIG-202，spec §14.9）：沙箱换算出的是编译后脚本里的行列，这里再换回出错的那个观察点自己的代码，
// 并标明是哪一处引用、库里哪条哪个修订。回测、启动预热、逐根推进三条路都经过它；不在观察点代码里的错误原样返回。

export function locateObservationErrors(
  sandbox: ScriptSandbox,
  repository: Pick<StrategyRepository, "getVersion">,
): ScriptSandbox {
  // 只在出错且带位置时读一次版本源码（逐根推进的正常路径不多读库）。
  function annotate(versionId: string, error: BacktestError): BacktestError {
    if (error.location === null) return error;
    const source = repository.getVersion(versionId)?.source;
    const observation =
      source === undefined ? null : locateInCustomObservation(source, error.location);
    return observation === null ? error : { ...error, observation };
  }

  return {
    async backtest(request) {
      const outcome = await sandbox.backtest(request);
      return outcome.ok
        ? outcome
        : { ...outcome, error: annotate(request.versionId, outcome.error) };
    },
    async warmup(request) {
      const outcome = await sandbox.warmup(request);
      return outcome.ok
        ? outcome
        : { ...outcome, error: annotate(request.versionId, outcome.error) };
    },
    async step(request) {
      const result = await sandbox.step(request);
      if (!result.ok) return { ...result, error: annotate(request.versionId, result.error) };
      const { error } = result.outcome;
      return error === null
        ? result
        : { ...result, outcome: { ...result.outcome, error: annotate(request.versionId, error) } };
    },
  };
}
