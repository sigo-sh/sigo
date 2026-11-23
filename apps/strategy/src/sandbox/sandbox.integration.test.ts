import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  DSL_GLOBALS,
  RunConfigSchema,
  type BacktestOutcome,
  type EngineSnapshot,
  type ExecutableVersion,
} from "@sigla/strategy/server";

import { createDynamicWorkerSandbox } from "./dynamicWorkerSandbox";
import { PRELUDE_MODULE } from "./moduleNames";
import { sandboxWorkerCode } from "./workerCode";

// 沙箱外壳（SIGLA-1870，ADR-0227 第 3 条）：真 Dynamic Workers（miniflare 的 worker loader）。
// 第二道防线：手写的产物绕过静态校验，直接拿去打屏蔽层——时间、随机数、网络、代码生成、跨版本污染都要被挡住。
// ⚠️ 本地 workerd 不执行 `cpuMs` 和内存上限（FINDINGS §2 / §4），真死循环会卡死测试进程：这里只用替身 loader 注入平台报错，
// 验证「超 CPU / 超内存 → 失败的回测」的归类；真终止在 staging 上跑（scripts/sandbox-smoke.mjs）。

const H4 = 4 * 60 * 60 * 1000;
const T0 = Date.UTC(2025, 0, 1);

/** 产物契约（`compiledScript.ts`）：函数头独占第 1 行，脚本从第 2 行起。手写产物 = 跳过静态校验。 */
function rawCompiled(body: string): string {
  return `function (${DSL_GLOBALS.join(", ")}) {"use strict";\n${body}\n}`;
}

const input = {
  config: RunConfigSchema.parse({ coin: "BTC", interval: "4h", leverage: 1 }),
  market: {
    coin: "BTC",
    szDecimals: 5,
    maxLeverage: 40,
    marginTiers: [{ lowerBound: "0", maxLeverage: 40 }],
  },
  candles: [100, 110, 120, 115].map((close, index) => ({
    time: T0 + index * H4,
    open: String(close - 5),
    high: String(close + 5),
    low: String(close - 10),
    close: String(close),
    volume: "1",
  })),
  funding: [],
};

let sequence = 0;

/** 每个用例一个新的版本 id（新的包 id，互不复用 isolate）。 */
function versionsOf(...bodies: string[]): ExecutableVersion[] {
  return bodies.map((body) => {
    sequence += 1;
    return {
      id: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
      compiled: rawCompiled(body),
    };
  });
}

function backtestIn(
  versions: readonly ExecutableVersion[],
  versionId: string,
  loader = env.LOADER,
) {
  const sorted = [...versions].sort((a, b) => (a.id < b.id ? -1 : 1));
  return createDynamicWorkerSandbox(loader).backtest({
    bundle: { versionIds: sorted.map((version) => version.id), loadCode: () => sorted },
    versionId,
    input,
  });
}

async function failureOf(body: string): Promise<string> {
  const [version] = versionsOf(body);
  if (version === undefined) throw new Error("no version");
  const outcome = await backtestIn([version], version.id);
  if (outcome.ok) throw new Error("expected the script to fail");
  return `${outcome.error.code}: ${outcome.error.message}`;
}

describe("屏蔽层：绕过静态校验的脚本也拿不到时间、随机数、网络和代码生成", () => {
  it.each([
    ["读时间", "Date.now();", "runtime_error: ReferenceError: Date is not defined"],
    ["经 globalThis 读时间", "globalThis['Da' + 'te'].now();", "runtime_error: TypeError"],
    [
      "高精度时钟",
      "performance.now();",
      "runtime_error: ReferenceError: performance is not defined",
    ],
    [
      "随机数",
      "Math.random();",
      "runtime_error: TypeError: Math.random is not available in strategy scripts",
    ],
    [
      "经属性描述符取随机数",
      "Object.getOwnPropertyDescriptor(Math, 'ran' + 'dom').value();",
      "runtime_error: TypeError: Math.random is not available in strategy scripts",
    ],
    [
      "crypto",
      "crypto.getRandomValues(new Uint8Array(1));",
      "runtime_error: ReferenceError: crypto is not defined",
    ],
    [
      "Intl 旁路读时间",
      "new Intl.DateTimeFormat().format();",
      "runtime_error: ReferenceError: Intl is not defined",
    ],
    ["网络", "fetch('https://example.com/');", "runtime_error: TypeError: fetch is not a function"],
    ["eval", "eval('1');", "runtime_error: ReferenceError: eval is not defined"],
    [
      "构造器链生成代码",
      "(() => 0)['constr' + 'uctor']('return 1')();",
      "runtime_error: EvalError",
    ],
    ["往全局对象写", "globalThis.leak = 1;", "runtime_error: TypeError"],
    ["改内建原型", "Array.prototype.leak = 1;", "runtime_error: TypeError"],
    [
      "借捕获到的 ScriptError 原型跨调用存东西",
      "try { close.at(-1); } catch (error) { Object.getPrototypeOf(error).stash = []; }",
      "runtime_error: TypeError",
    ],
    ["往平台注入的对象上挂数据（绕过 state 上限）", "ta.stash = [];", "runtime_error: TypeError"],
  ])("%s", async (_, body, expected) => {
    expect(await failureOf(body)).toContain(expected);
  });

  it("同一个包里的版本互相污染不了：A 改不了内建，B 看到的是原样", async () => {
    const [a, b] = versionsOf(
      "try { Math.max = () => 42; } catch (error) {}\nstrategy.entry('a', 'long', { qty: 0.1, qty_type: 'fixed' });",
      "if (Math.max(1, 2) !== 2) throw new Error('polluted');",
    );
    if (a === undefined || b === undefined) throw new Error("no versions");
    expect((await backtestIn([a, b], a.id)).ok).toBe(true);
    expect((await backtestIn([a, b], b.id)).ok).toBe(true);
  });

  it("断网（globalOutbound: null）独立于屏蔽层生效：拿掉屏蔽层，fetch 照样被平台拒绝", async () => {
    const [version] = versionsOf("fetch('https://example.com/').then(() => 0);");
    if (version === undefined) throw new Error("no version");
    const code = sandboxWorkerCode([version], "backtest");
    // 不走 versionsOf 的包：屏蔽层换成空模块，版本里直接打一次 fetch，看平台怎么回。
    const probe = env.LOADER.get(`network-probe-${version.id}`, () => ({
      ...code,
      modules: {
        ...code.modules,
        [PRELUDE_MODULE]: "",
        "probe.js": `export async function probe() { try { const response = await fetch("https://example.com/"); return "status " + response.status; } catch (error) { return String(error); } }`,
        "entry.js": `import { WorkerEntrypoint } from "cloudflare:workers";\nimport { probe } from "./probe.js";\nexport default class extends WorkerEntrypoint { probe() { return probe(); } }`,
      },
    }));
    const entrypoint = probe.getEntrypoint() as unknown as { probe(): Promise<string> };
    expect(await entrypoint.probe()).toContain("not permitted to access the internet");
  });
});

describe("沙箱包：一个 Worker 里多个版本按 id 分发", () => {
  it("各跑各的脚本；包里没有的版本是引擎错误（抛出，不是失败的回测）", async () => {
    const [entering, idle] = versionsOf(
      "if (close.at(0) === 110) strategy.entry('a', 'long', { qty: 0.1, qty_type: 'fixed' });",
      "",
    );
    if (entering === undefined || idle === undefined) throw new Error("no versions");
    const fills = (outcome: BacktestOutcome) => (outcome.ok ? outcome.result.fills.length : -1);
    expect(fills(await backtestIn([entering, idle], entering.id))).toBe(1);
    expect(fills(await backtestIn([entering, idle], idle.id))).toBe(0);
    await expect(
      backtestIn([entering, idle], "00000000-0000-4000-8000-ffffffffffff"),
    ).rejects.toThrow("unknown version");
  });

  it("运行时出错带源码行列（版本模块名就是栈帧里的文件名）", async () => {
    const [version] = versionsOf("const a = 1;\nconst b = null;\n  b.call(a);");
    if (version === undefined) throw new Error("no version");
    const outcome = await backtestIn([version], version.id);
    expect(outcome.ok ? null : outcome.error).toMatchObject({
      code: "runtime_error",
      barTime: T0,
      location: { line: 3, column: 5 },
    });
  });
});

describe("被平台掐掉：按报错原文归类（本地不执行上限，用替身 loader 注入）", () => {
  function failingLoader(error: Error): WorkerLoader {
    const fail = () => Promise.reject(error);
    const entrypoint = { backtest: fail, warmup: fail, step: fail };
    const stub = { getEntrypoint: () => entrypoint } as unknown as WorkerStub;
    return { get: () => stub, load: () => stub };
  }

  it.each([
    ["Worker exceeded CPU time limit.", "cpu_limit_exceeded"],
    ["Worker exceeded memory limit.", "memory_limit_exceeded"],
  ] as const)("%s → 失败的回测 %s", async (message, code) => {
    const [version] = versionsOf("");
    if (version === undefined) throw new Error("no version");
    const outcome = await backtestIn([version], version.id, failingLoader(new Error(message)));
    expect(outcome).toMatchObject({ ok: false, error: { code, barTime: null, location: null } });
  });

  it("推进一步被掐掉：ok: false，说明写单次求值的上限；预热被掐掉：启动失败", async () => {
    const [version] = versionsOf("");
    if (version === undefined) throw new Error("no version");
    const sandbox = createDynamicWorkerSandbox(
      failingLoader(new Error("Worker exceeded CPU time limit.")),
    );
    const bundle = { versionIds: [version.id], loadCode: () => [version] };
    const candle = input.candles[0];
    if (candle === undefined) throw new Error("no candle");
    const step = await sandbox.step({
      bundle,
      versionId: version.id,
      input: { ...input, snapshot: null, candle, mode: "trade" },
    });
    expect(step).toMatchObject({ ok: false, error: { code: "cpu_limit_exceeded" } });
    expect(!step.ok && step.error.message).toContain("100 ms");
    const warmup = await sandbox.warmup({ bundle, versionId: version.id, input });
    expect(warmup).toMatchObject({ ok: false, error: { code: "cpu_limit_exceeded" } });
  });

  it("别的平台错误（如 loader 子请求超限）照抛：那是引擎 / 平台问题，不算脚本的错", async () => {
    const [version] = versionsOf("");
    if (version === undefined) throw new Error("no version");
    const error = new Error("Too many subrequests by single Worker invocation.");
    await expect(backtestIn([version], version.id, failingLoader(error))).rejects.toThrow(
      "Too many subrequests",
    );
  });
});

describe("模拟部署：预热与推进一步（SIGLA-1877）", () => {
  const candles = Array.from({ length: 24 }, (_, index) => {
    const close = 100 + 10 * Math.sin(index / 2);
    return {
      time: T0 + index * H4,
      open: (close - 1).toFixed(2),
      high: (close + 3).toFixed(2),
      low: (close - 3).toFixed(2),
      close: close.toFixed(2),
      volume: "1",
    };
  });
  const crossing = [
    "const fast = ta.ema(close, 2);",
    "const slow = ta.sma(close, 4);",
    "state.bars = (typeof state.bars === 'number' ? state.bars : 0) + 1;",
    "if (ta.crossover(fast, slow)) strategy.entry('L', 'long', { reason: 'bar ' + state.bars });",
    "if (ta.crossunder(fast, slow)) strategy.close('L');",
  ].join("\n");

  function bundleOf(version: ExecutableVersion) {
    return { versionIds: [version.id], loadCode: () => [version] };
  }

  it("部署强平即停的标记经 RPC 生效：开盘强平后不反手、不求值；回测仍继续", async () => {
    const [version] = versionsOf(
      [
        "state.n = (typeof state.n === 'number' ? state.n : 0) + 1;",
        "if (state.n === 1) strategy.entry('L', 'long');",
        "if (state.n === 2) strategy.entry('S', 'short');",
      ].join("\n"),
    );
    if (version === undefined) throw new Error("no version");
    const sandbox = createDynamicWorkerSandbox(env.LOADER);
    const config = RunConfigSchema.parse({
      ...input.config,
      leverage: 5,
      costs: { slippageBps: 0, hlFeeRate: "0" },
    });
    const bars = ["100", "100", "50"].map((price, index) => ({
      time: T0 + index * H4,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: "1",
    }));
    let snapshot: EngineSnapshot | null = null;
    for (const candle of bars) {
      const stepped = await sandbox.step({
        bundle: bundleOf(version),
        versionId: version.id,
        input: {
          config,
          market: input.market,
          candle,
          funding: [],
          snapshot,
          mode: "trade",
          stopOnLiquidation: true,
        },
      });
      if (!stepped.ok) throw new Error(stepped.error.message);
      expect(stepped.outcome.error).toBeNull();
      snapshot = stepped.outcome.snapshot;
      if (candle.open === "50") {
        expect(stepped.outcome.events.fills).toMatchObject([
          { action: "close", trigger: "liquidation" },
        ]);
      }
    }
    expect(snapshot).toMatchObject({
      pending: [],
      ledger: { cash: "8000", position: null, limitEntries: [], exits: [], armed: [] },
    });
    expect(JSON.parse(snapshot?.signal.state ?? "{}")).toEqual({ n: 2 });
    const whole = await sandbox.backtest({
      bundle: bundleOf(version),
      versionId: version.id,
      input: { config, market: input.market, candles: bars, funding: [] },
    });
    if (!whole.ok) throw new Error(whole.error.message);
    expect(whole.result.fills.at(-1)).toMatchObject({ action: "open", side: "sell" });
    expect(whole.result.summary.finalEquity).toBe("7996");
  });

  /** 每个整点一条资金费（正负交替），推进时每根只给这根时段的（同生产）。 */
  const funding = Array.from({ length: candles.length * 4 }, (_, index) => ({
    time: T0 + index * (H4 / 4) + 7,
    rate: index % 2 === 0 ? "0.0001" : "-0.00005",
  }));

  it("快照经 RPC 往返：沙箱里逐根推进与沙箱里一次性回测结果相同（含资金费）", async () => {
    const [version] = versionsOf(crossing);
    if (version === undefined) throw new Error("no version");
    const sandbox = createDynamicWorkerSandbox(env.LOADER);
    const whole = await sandbox.backtest({
      bundle: bundleOf(version),
      versionId: version.id,
      input: { ...input, candles, funding },
    });
    if (!whole.ok) throw new Error(whole.error.message);
    let snapshot: EngineSnapshot | null = null;
    const fills: unknown[] = [];
    const equity: unknown[] = [];
    for (const candle of candles) {
      const step = await sandbox.step({
        bundle: bundleOf(version),
        versionId: version.id,
        input: {
          ...input,
          snapshot,
          candle,
          funding: funding.filter(
            (rate) => rate.time >= candle.time && rate.time < candle.time + H4,
          ),
          mode: "trade",
        },
      });
      if (!step.ok || step.outcome.error !== null) throw new Error("step failed");
      snapshot = step.outcome.snapshot;
      fills.push(...step.outcome.events.fills);
      equity.push(step.outcome.events.equity);
    }
    expect(whole.result.fills.length).toBeGreaterThan(1);
    expect(whole.result.summary.funding).not.toBe("0");
    expect(fills).toEqual(whole.result.fills);
    expect(equity).toEqual(whole.result.equityCurve);
  });

  it("预热后接着推进：预热期不交易", async () => {
    const [version] = versionsOf(crossing);
    if (version === undefined) throw new Error("no version");
    const sandbox = createDynamicWorkerSandbox(env.LOADER);
    const warmed = await sandbox.warmup({
      bundle: bundleOf(version),
      versionId: version.id,
      input: { ...input, candles: candles.slice(0, 20) },
    });
    if (!warmed.ok) throw new Error(warmed.error.message);
    expect(warmed.snapshot.ledger.position).toBeNull();
    expect(JSON.parse(warmed.snapshot.signal.state)).toEqual({ bars: 20 });
  });

  it("推进一步时脚本出错：带源码位置，这根作废、快照照常往前走；预热时出错：带源码位置", async () => {
    const [version] = versionsOf("const a = close.at(0);\nconst b = null;\n  b.call(a);");
    if (version === undefined) throw new Error("no version");
    const sandbox = createDynamicWorkerSandbox(env.LOADER);
    const candle = candles[0];
    if (candle === undefined) throw new Error("no candle");
    const step = await sandbox.step({
      bundle: bundleOf(version),
      versionId: version.id,
      input: { ...input, snapshot: null, candle, mode: "trade" },
    });
    expect(step).toMatchObject({
      ok: true,
      outcome: {
        error: { code: "runtime_error", barTime: candle.time, location: { line: 3, column: 5 } },
      },
    });
    expect(step.ok && step.outcome.snapshot.signal.bars).toHaveLength(1);
    const warmup = await sandbox.warmup({
      bundle: bundleOf(version),
      versionId: version.id,
      input: { ...input, candles },
    });
    expect(warmup).toMatchObject({ ok: false, error: { location: { line: 3, column: 5 } } });
  });
});
