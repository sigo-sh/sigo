import type {
  RunBacktestRequest,
  RunBacktestResult,
  SandboxStepResult,
  ScriptSandbox,
} from "@sigla/strategy/server";

import type { EvaluationOutcome, StrategyMetrics } from "../platform/metrics";
import type { SandboxTier } from "./workerCode";

// 沙箱计量（SIGLA-1886，spec §9）：逐根求值的耗时与结果、回测的耗时与复用（调用方量墙钟），以及 Dynamic Worker tail 的 CPU
//（`SandboxTailer` 收）。只记结局与数字：报错原文、脚本内容不进指标（spec §9）。

/** 一次逐根求值的结果分类（告警的失败率 = 非 `ok` 的占比）。 */
function evaluationOutcome(result: SandboxStepResult): EvaluationOutcome {
  if (result.ok) return result.outcome.error === null ? "ok" : "script_error";
  // 失败结果只来自沙箱掐掉调用（超 CPU / 超内存，`dynamicWorkerSandbox` 的 `guarded`）。
  const limit = result.error;
  return limit.code === "cpu_limit_exceeded" || limit.code === "memory_limit_exceeded"
    ? limit.code
    : "script_error";
}

/** 包一层：逐根求值（`step`）记耗时与结果；回测与预热原样转发（回测在 runner 层记）。 */
export function meteredSandbox(
  inner: ScriptSandbox,
  metrics: Pick<StrategyMetrics, "evaluation">,
  now: () => number = () => Date.now(),
): ScriptSandbox {
  return {
    backtest: (request) => inner.backtest(request),
    warmup: (request) => inner.warmup(request),
    async step(request) {
      const started = now();
      try {
        const result = await inner.step(request);
        metrics.evaluation({ outcome: evaluationOutcome(result), durationMs: now() - started });
        return result;
      } catch (error) {
        metrics.evaluation({ outcome: "platform_error", durationMs: now() - started });
        throw error;
      }
    },
  };
}

/** 包一层排队的回测：记耗时、结局（跑完的为 completed / failed，没跑成的为错误码）与是否复用。 */
export function meteredBacktestRunner(
  run: (request: RunBacktestRequest) => Promise<RunBacktestResult>,
  metrics: Pick<StrategyMetrics, "backtest">,
  now: () => number = () => Date.now(),
): (request: RunBacktestRequest) => Promise<RunBacktestResult> {
  return async (request) => {
    const started = now();
    const result = await run(request);
    metrics.backtest({
      status: result.ok ? result.backtest.outcome.status : result.error,
      reused: result.ok && result.reused,
      durationMs: now() - started,
    });
    return result;
  };
}

/** tail 事件里用到的那几个字段（`TraceItem` 的子集）。 */
export interface SandboxTraceEvent {
  readonly outcome: string;
  readonly cpuTime: number;
  readonly wallTime: number;
  readonly event: object | null;
}

/** 一条 tail → `sandbox_trace` 的字段：RPC 调用取方法名（step / warmup / backtest），别的记 unknown。 */
export function traceMetric(event: SandboxTraceEvent, tier: SandboxTier) {
  const method =
    event.event !== null && "rpcMethod" in event.event && typeof event.event.rpcMethod === "string"
      ? event.event.rpcMethod
      : "unknown";
  return {
    tier,
    outcome: event.outcome,
    method,
    cpuMs: event.cpuTime,
    wallMs: event.wallTime,
  };
}
