import type {
  BacktestError,
  BacktestOutcome,
  SandboxBacktestInput,
  SandboxBundle,
  SandboxStepInput,
  SandboxStepResult,
  SandboxWarmupInput,
  ScriptSandbox,
  StepOutcome,
  WarmupOutcome,
} from "@sigla/strategy/server";

import { SANDBOX_CPU_MS } from "./limits";
import { SANDBOX_BUILD_INPUT, sandboxWorkerCode, type SandboxTier } from "./workerCode";

// ScriptSandbox 的 Dynamic Workers 实现（ADR-0227 第 3 条，SIGLA-1865 FINDINGS「对 SIGLA-1870 的落地口径」）：
// - 只用 `get(id)`，不用 `load()`（后者每次调用都按一个新 Worker 计费）；id 由内容决定——同 id 必须同代码同配置。
// - 一个沙箱包一个 id：所有者当天的版本打在一起，计费按「每天用到的不同 Worker」算，当天不改动只算 1 个。CPU 上限分两档
//   （回测与启动预热 / 模拟部署逐根推进，SIGLA-1877），各是一个 Worker。
// - 被掐掉（超 CPU / 超内存）按报错原文归类成脚本层面的失败；不按 `overloaded` / `remote` 分类（两种都带 overloaded）。
//   其余异常（未知版本、loader 子请求超限、平台故障）是引擎 / 平台问题，原样抛给调用方。

interface SandboxEntrypoint {
  backtest(versionId: string, input: SandboxBacktestInput): Promise<BacktestOutcome>;
  warmup(versionId: string, input: SandboxWarmupInput): Promise<WarmupOutcome>;
  step(versionId: string, input: SandboxStepInput): Promise<StepOutcome>;
}

function cpuLimitText(tier: SandboxTier): string {
  const ms = SANDBOX_CPU_MS[tier];
  return ms < 1000 ? `${ms} ms` : `${ms / 1000} s`;
}

const LIMIT_ERRORS: readonly (readonly [
  string,
  BacktestError["code"],
  (tier: SandboxTier) => string,
])[] = [
  [
    "Worker exceeded CPU time limit.",
    "cpu_limit_exceeded",
    (tier) =>
      `the script used more than ${cpuLimitText(tier)} of CPU time and was stopped; look for loops that never end or work that grows with every bar`,
  ],
  [
    "Worker exceeded memory limit.",
    "memory_limit_exceeded",
    () =>
      "the script used more than 128 MB of memory and was stopped; avoid building large arrays or objects",
  ],
];

/** 沙箱把这次调用掐掉了 → 脚本层面的失败（说明按这一档的上限写）；别的异常 → null。 */
export function sandboxLimitError(error: unknown, tier: SandboxTier): BacktestError | null {
  const message = error instanceof Error ? error.message : "";
  const match = LIMIT_ERRORS.find(([text]) => message.includes(text));
  if (match === undefined) return null;
  const [, code, explain] = match;
  return { code, message: explain(tier), barTime: null, location: null };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

let buildDigest: Promise<string> | undefined;

/** 包 id = 档位 + 构建产物 + 包里的版本 id（已排序）的哈希。 */
export async function sandboxBundleId(
  versionIds: readonly string[],
  tier: SandboxTier,
): Promise<string> {
  buildDigest ??= sha256Hex(SANDBOX_BUILD_INPUT);
  return `strategy-bundle-${tier}:${await sha256Hex(`${await buildDigest}\n${versionIds.join("\n")}`)}`;
}

/** 沙箱的观察者（SIGLA-1886，spec §9 指标）：用到了哪个 Dynamic Worker、给它挂哪些 tail。 */
export interface SandboxObserver {
  /** 这次调用要用的 Dynamic Worker（包 id = Worker id，计费单位）。 */
  workerUsed(id: string, tier: SandboxTier): void;
  /** 给 Worker 挂的 tail：runtime 把每次调用的 CPU 时间与结局投过去。Worker 按 id 缓存，只在第一次装载时取。 */
  tails(tier: SandboxTier): readonly Fetcher[];
}

/** `loader` 可换成替身（测试注入平台报错）。 */
export function createDynamicWorkerSandbox(
  loader: WorkerLoader,
  observer?: SandboxObserver,
): ScriptSandbox {
  async function entrypointFor(bundle: SandboxBundle, tier: SandboxTier) {
    const id = await sandboxBundleId(bundle.versionIds, tier);
    observer?.workerUsed(id, tier);
    const worker = loader.get(id, () =>
      sandboxWorkerCode(bundle.loadCode(), tier, observer?.tails(tier) ?? []),
    );
    return worker.getEntrypoint() as unknown as SandboxEntrypoint;
  }

  /** 调一次沙箱；被掐掉 → `onLimit` 给出的失败结果。 */
  async function guarded<T>(
    tier: SandboxTier,
    call: () => Promise<T>,
    onLimit: (error: BacktestError) => T,
  ): Promise<T> {
    try {
      return await call();
    } catch (error) {
      const limit = sandboxLimitError(error, tier);
      if (limit === null) throw error;
      // 只记结构化事件（spec §9：不记脚本内容）。
      console.warn(JSON.stringify({ event: "strategy_sandbox_limit", code: limit.code, tier }));
      return onLimit(limit);
    }
  }

  const failed = (error: BacktestError) => ({ ok: false as const, error });

  return {
    async backtest({ bundle, versionId, input }) {
      const entrypoint = await entrypointFor(bundle, "backtest");
      return guarded("backtest", () => entrypoint.backtest(versionId, input), failed);
    },
    async warmup({ bundle, versionId, input }) {
      const entrypoint = await entrypointFor(bundle, "backtest");
      return guarded("backtest", () => entrypoint.warmup(versionId, input), failed);
    },
    async step({ bundle, versionId, input }) {
      const entrypoint = await entrypointFor(bundle, "evaluate");
      return guarded<SandboxStepResult>(
        "evaluate",
        async () => ({ ok: true, outcome: await entrypoint.step(versionId, input) }),
        failed,
      );
    },
  };
}
