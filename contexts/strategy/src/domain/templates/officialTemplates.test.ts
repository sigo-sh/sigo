import { describe, expect, it } from "vitest";

import { runBacktest } from "../engine/backtest";
import { compileForTest } from "../script/__fixtures__/loadCompiled";
import { compileScript } from "../script/compileScript";
import type { StrategyDsl } from "../signal/dsl";
import { createSignalRuntime } from "../signal/runtime";
import type { ArchiveCandle } from "../value-objects/marketData";
import { RunConfigSchema } from "../value-objects/runConfig";
import { listOfficialTemplates, OFFICIAL_TEMPLATES } from "./officialTemplates";

// 官方模板和用户脚本一样经静态校验与转译执行。数值口径由黄金回测守（goldenBacktest.test.ts）。

/** 运行时真正注入给脚本的 DSL（抓一次求值时的 dsl），用来核对模板只调用已实现的方法。 */
function captureInjectedDsl(): StrategyDsl {
  let captured: StrategyDsl | null = null;
  const runtime = createSignalRuntime((dsl) => {
    captured = dsl;
  }, {});
  runtime.evaluate({ open: 1, high: 1, low: 1, close: 1, volume: 1 });
  if (captured === null) throw new Error("script was not evaluated");
  return captured;
}

type DslNamespace = keyof Pick<StrategyDsl, "input" | "ta" | "strategy">;

/** 源码里 `input.x` / `ta.x` / `strategy.x` 的方法名。静态校验只管全局名、不管成员，`ta.highest` 这种要在这里挡。 */
function extractDslCalls(source: string): readonly (readonly [DslNamespace, string])[] {
  return [...source.matchAll(/\b(input|ta|strategy)\.(\w+)/g)].map(
    ([, api, method]) => [api as DslNamespace, method ?? ""] as const,
  );
}

describe("官方模板清单（SIGLA-1885）", () => {
  it("保留三个旧 ID 并追加结构化版本，id 不重复", () => {
    const ids = OFFICIAL_TEMPLATES.map((template) => template.id);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["ema-trend", "rsi-reversion", "channel-breakout"]));
  });

  it.each(listOfficialTemplates().map((template) => [template.id, template] as const))(
    "%s：有名称与说明，参数都带默认值，只用已实现的 DSL 方法",
    (_, template) => {
      expect(template.name.trim()).not.toBe("");
      expect(template.description.trim()).not.toBe("");
      const compiled = compileScript(template.source);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
      expect(compiled.params.length).toBeGreaterThan(0);
      const dsl = captureInjectedDsl();
      const calls = extractDslCalls(template.source);
      expect(calls.length).toBeGreaterThan(0);
      for (const [api, method] of calls) {
        expect(Object.keys(dsl[api]), `${api}.${method}`).toContain(method);
      }
    },
  );

  it("列表（GET /templates）：每项带参数声明与默认值，和保存版本时静态取到的一样", () => {
    const listed = listOfficialTemplates();
    expect(listed.map((template) => template.id)).toEqual(
      OFFICIAL_TEMPLATES.map((template) => template.id),
    );
    expect(listed.find((template) => template.id === "channel-breakout")).toMatchObject({
      name: "Channel breakout",
      params: [
        { kind: "int", title: "Entry channel length", defval: 20, minval: 2, maxval: 500 },
        { kind: "int", title: "Exit channel length", defval: 10, minval: 2, maxval: 500 },
        { kind: "float", title: "Stop loss %", defval: 5, minval: 0.1, maxval: 50 },
      ],
    });
    expect(listed.find((template) => template.id === "ema-trend")?.params).toEqual([
      { kind: "int", title: "Fast EMA length", defval: 12, minval: 1, maxval: 200 },
      { kind: "int", title: "Slow EMA length", defval: 26, minval: 2, maxval: 400 },
    ]);
  });
});

/** 确定性的锯齿行情：够长、有涨有跌，让每个模板都触发开平仓。 */
function zigzag(count: number): ArchiveCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + 20 * Math.sin(index / 6) + (index % 7);
    const open = close - 1.5;
    return {
      time: Date.UTC(2025, 0, 1) + index * 3_600_000,
      open: open.toFixed(2),
      high: (close + 2).toFixed(2),
      low: (open - 2).toFixed(2),
      close: close.toFixed(2),
      volume: "1",
    };
  });
}

describe("官方模板", () => {
  it.each(listOfficialTemplates().map((template) => [template.id, template] as const))(
    "%s：转译后能跑、会开平仓",
    (_, template) => {
      const outcome = runBacktest({
        ...compileForTest(template.source),
        config: RunConfigSchema.parse({ coin: "BTC", interval: "1h", leverage: 2 }),
        market: {
          coin: "BTC",
          szDecimals: 5,
          maxLeverage: 40,
          marginTiers: [{ lowerBound: "0", maxLeverage: 40 }],
        },
        candles: zigzag(400),
        funding: [],
      });
      if (!outcome.ok) throw new Error(outcome.error.message);
      expect(outcome.result.trades.length).toBeGreaterThan(0);
    },
  );

  it("参数声明（保存版本时静态取）", () => {
    const rsi = listOfficialTemplates().find((template) => template.id === "rsi-reversion");
    const compiled = rsi === undefined ? null : compileScript(rsi.source);
    expect(compiled?.ok && compiled.params).toEqual([
      { kind: "int", title: "RSI length", defval: 14, minval: 2, maxval: 100 },
      { kind: "float", title: "Oversold level", defval: 30, minval: 1, maxval: 50 },
      { kind: "float", title: "Exit level", defval: 50, minval: 10, maxval: 90 },
    ]);
  });
});
