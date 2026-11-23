import { WorkerEntrypoint } from "cloudflare:workers";

import type { Env } from "../bindings";
import { StrategyMetrics } from "../platform/metrics";
import { traceMetric } from "./sandboxMetrics";
import type { SandboxTier } from "./workerCode";

// 沙箱 Dynamic Worker 的 tail 入口（SIGLA-1886，spec §9「求值的 CPU」）：所有者 DO 装载沙箱时把它挂到 Worker 的 `tails` 上，
// runtime 在每次调用结束后把 `TraceItem`（cpuTime / wallTime / outcome）投过来，这里写成 `sandbox_trace` 指标。
// - 只是抽样：tail 不保证投回、可能晚到（SIGLA-1865 FINDINGS §6）；本地 cpu / wall 恒为 0。
// - 只记数字与结局：`TraceItem` 里的日志与异常原文（可能带脚本内容）一律不碰（spec §9）。

/** 装载时由所有者 DO 绑上：tail 收到时已不在那次调用的上下文里。 */
export interface SandboxTailProps {
  /** 所有者（users 的 user_id），指标 index。 */
  readonly owner: string;
  readonly tier: SandboxTier;
}

export class SandboxTailer extends WorkerEntrypoint<Env, SandboxTailProps> {
  override tail(events: TraceItem[]): void {
    const { owner, tier } = this.ctx.props;
    const metrics = new StrategyMetrics(this.env.STRATEGY_METRICS, owner);
    for (const event of events) metrics.sandboxTrace(traceMetric(event, tier));
  }
}
