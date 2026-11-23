import { describe, expect, it } from "vitest";

import type {
  RunBacktestResult,
  SandboxStepResult,
  ScriptSandbox,
  StepOutcome,
} from "@sigla/strategy/server";

import type { StrategyMetrics } from "../platform/metrics";
import { meteredBacktestRunner, meteredSandbox, traceMetric } from "./sandboxMetrics";

// 沙箱计量（SIGLA-1886，spec §9）：逐根求值的耗时与结果、回测的耗时与复用、Dynamic Worker tail 的 CPU。

type Recorded = { method: string; args: unknown };

function recordingMetrics() {
  const recorded: Recorded[] = [];
  const metrics = {
    evaluation: (args: unknown) => recorded.push({ method: "evaluation", args }),
    backtest: (args: unknown) => recorded.push({ method: "backtest", args }),
  } as unknown as Pick<StrategyMetrics, "evaluation" | "backtest">;
  return { recorded, metrics };
}

/** 每次调用推进 25 ms 的假时钟。 */
function ticking() {
  let now = 1_000;
  return () => (now += 25);
}

const OUTCOME = { snapshot: {}, events: {}, error: null } as unknown as StepOutcome;
const SCRIPT_ERROR = {
  code: "runtime_error",
  message: "boom",
  barTime: 1,
  location: { line: 3, column: 1 },
} as const;

function sandboxReturning(step: () => Promise<SandboxStepResult>): ScriptSandbox {
  const unused = () => Promise.reject(new Error("unused"));
  return { backtest: unused, warmup: unused, step };
}

describe("meteredSandbox：逐根求值记耗时与结果", () => {
  it("ok / 这根脚本出错 / 被沙箱掐掉 / 沙箱本身失败（照常抛）各记一类", async () => {
    const { recorded, metrics } = recordingMetrics();
    const results: (() => Promise<SandboxStepResult>)[] = [
      () => Promise.resolve({ ok: true, outcome: OUTCOME }),
      () => Promise.resolve({ ok: true, outcome: { ...OUTCOME, error: SCRIPT_ERROR } }),
      () =>
        Promise.resolve({
          ok: false,
          error: { code: "cpu_limit_exceeded", message: "", barTime: null, location: null },
        }),
      () => Promise.reject(new Error("loader down")),
    ];
    let call = 0;
    const sandbox = meteredSandbox(
      sandboxReturning(() => results[call++]!()),
      metrics,
      ticking(),
    );
    const request = {} as Parameters<ScriptSandbox["step"]>[0];
    await sandbox.step(request);
    await sandbox.step(request);
    await sandbox.step(request);
    await expect(sandbox.step(request)).rejects.toThrow("loader down");
    expect(recorded.map(({ args }) => args)).toEqual([
      { outcome: "ok", durationMs: 25 },
      { outcome: "script_error", durationMs: 25 },
      { outcome: "cpu_limit_exceeded", durationMs: 25 },
      { outcome: "platform_error", durationMs: 25 },
    ]);
  });
});

describe("meteredBacktestRunner：回测记耗时、结局与复用", () => {
  it("跑完记回测结局与是否复用；没跑成记错误码", async () => {
    const { recorded, metrics } = recordingMetrics();
    const results: RunBacktestResult[] = [
      {
        ok: true,
        reused: true,
        backtest: { outcome: { status: "completed" } },
      } as unknown as RunBacktestResult,
      { ok: false, error: "quota_exceeded", resetsAt: 0 },
    ];
    let call = 0;
    const run = meteredBacktestRunner(() => Promise.resolve(results[call++]!), metrics, ticking());
    const request = {} as Parameters<typeof run>[0];
    await run(request);
    await run(request);
    expect(recorded.map(({ args }) => args)).toEqual([
      { status: "completed", reused: true, durationMs: 25 },
      { status: "quota_exceeded", reused: false, durationMs: 25 },
    ]);
  });
});

describe("traceMetric：Dynamic Worker 的 tail → sandbox_trace", () => {
  it("取 CPU / 墙钟 / 结局 / RPC 方法；不是 RPC 调用记 unknown（报错原文不进指标）", () => {
    expect(
      traceMetric(
        { outcome: "exceededCpu", cpuTime: 2199, wallTime: 2333, event: { rpcMethod: "step" } },
        "evaluate",
      ),
    ).toEqual({
      tier: "evaluate",
      outcome: "exceededCpu",
      method: "step",
      cpuMs: 2199,
      wallMs: 2333,
    });
    expect(
      traceMetric({ outcome: "ok", cpuTime: 0, wallTime: 0, event: null }, "backtest"),
    ).toEqual({ tier: "backtest", outcome: "ok", method: "unknown", cpuMs: 0, wallMs: 0 });
  });
});
