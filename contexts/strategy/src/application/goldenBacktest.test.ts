import { describe, expect, it } from "vitest";

import { runBacktest, type BacktestInput } from "../domain/engine/backtest";
import { compileForTest } from "../domain/script/__fixtures__/loadCompiled";
import type { CompiledScript } from "../domain/signal/dsl";
import { listOfficialTemplates, OFFICIAL_TEMPLATES } from "../domain/templates/officialTemplates";
import { RunConfigSchema } from "../domain/value-objects/runConfig";
import { createChunkedArchive } from "../infrastructure/archive/chunkedArchive";
import { SAMPLE_ARCHIVE_RANGE, sampleChunkSource } from "../infrastructure/archive/sampleArchive";
import { GOLDEN_TEMPLATE_BACKTESTS } from "../testing";

// 黄金回测（spec §10）：固定脚本 + 固定数据 → 固定结果。数据 = 样例归档（HL mainnet BTC 4h，2025 Q1）。
// 快照一变就是引擎行为变了：确认是有意的改动后跑 `pnpm -F @sigla/strategy test -u` 更新，并在提交说明里写明原因、
// 同时递增 ENGINE_VERSION（versions.ts）。

const archive = createChunkedArchive(sampleChunkSource);

/** 在整份样例归档（K 线 + 资金费 + 市场参数）上回测一个脚本。 */
async function backtestSample(
  script: CompiledScript | Pick<BacktestInput, "script" | "locateError">,
  leverage: number,
  params?: Readonly<Record<string, number>>,
) {
  const { coin, interval, from, to } = SAMPLE_ARCHIVE_RANGE;
  const market = await archive.market(coin);
  if (market === null) throw new Error("sample market missing");
  const [candles, funding] = await Promise.all([
    archive.candles(coin, interval, from, to),
    archive.funding(coin, from, to),
  ]);
  return runBacktest({
    ...(typeof script === "function" ? { script } : script),
    config: RunConfigSchema.parse({ coin, interval, leverage, params }),
    market: market.value,
    candles: candles.rows,
    funding: funding.rows,
  });
}

function backtestTemplate(
  templateId: string,
  leverage: number,
  params?: Readonly<Record<string, number>>,
) {
  const template = listOfficialTemplates().find((item) => item.id === templateId);
  if (template === undefined) throw new Error(`no template ${templateId}`);
  // 模板和用户脚本一样：源码 → 静态校验 → 转译产物（SIGLA-1870）。
  return backtestSample(compileForTest(template.source), leverage, params);
}

/** 每个官方模板的黄金回测用的杠杆（新增模板必须在这里配一份，SIGLA-1885）。 */
const TEMPLATE_GOLDENS = [
  ["rsi-reversion", 2],
  ["ema-trend", 3],
  ["channel-breakout", 2],
] as const;

const TEMPLATE_PARAM_OVERRIDES = [
  ["rsi-reversion", 2, { "RSI length": 7, "Oversold level": 40, "Exit level": 20 }],
  ["ema-trend", 3, { "Fast EMA length": 5, "Slow EMA length": 50 }],
  [
    "channel-breakout",
    2,
    { "Entry channel length": 2, "Exit channel length": 500, "Stop loss %": 0.1 },
  ],
] as const;

describe("黄金回测（样例归档：BTC 4h 2025-01 ~ 2025-03）", () => {
  it("每个官方模板都配了黄金回测；`/testing` 门给沙箱集成测的那份期望值一个不漏、杠杆相同", () => {
    expect(TEMPLATE_GOLDENS.map(([templateId]) => templateId).sort()).toEqual(
      OFFICIAL_TEMPLATES.filter((template) => template.kind === "code")
        .map((template) => template.id)
        .sort(),
    );
    expect(
      OFFICIAL_TEMPLATES.filter((template) => template.kind === "structured")
        .map((template) => template.id)
        .sort(),
    ).toEqual(TEMPLATE_GOLDENS.map(([templateId]) => `${templateId}-structured`).sort());
    const exported = Object.entries(GOLDEN_TEMPLATE_BACKTESTS).map(
      ([templateId, golden]) => [templateId, golden.leverage] as const,
    );
    expect(Object.fromEntries(exported)).toEqual(Object.fromEntries(TEMPLATE_GOLDENS));
  });

  it.each(TEMPLATE_GOLDENS)(
    "%s @ %ix：纯代码与结构化模板逐字节一致",
    async (templateId, leverage) => {
      const outcome = await backtestTemplate(templateId, leverage);
      if (!outcome.ok) throw new Error(outcome.error.message);
      expect(outcome.result.period.bars).toBe(540);
      expect(outcome.result.trades.length).toBeGreaterThan(0);
      await expect(`${JSON.stringify(outcome.result, null, 2)}\n`).toMatchFileSnapshot(
        `./__golden__/${templateId}.btc-4h-2025q1.json`,
      );
      const structured = await backtestTemplate(`${templateId}-structured`, leverage);
      if (!structured.ok) throw new Error(structured.error.message);
      expect(JSON.stringify(structured.result, null, 2)).toBe(
        JSON.stringify(outcome.result, null, 2),
      );
    },
  );

  it.each(TEMPLATE_PARAM_OVERRIDES)(
    "%s @ %ix：覆盖参数后纯代码与结构化模板仍逐字节一致",
    async (templateId, leverage, params) => {
      const [legacy, structured] = await Promise.all([
        backtestTemplate(templateId, leverage, params),
        backtestTemplate(`${templateId}-structured`, leverage, params),
      ]);
      if (!legacy.ok) throw new Error(legacy.error.message);
      if (!structured.ok) throw new Error(structured.error.message);
      expect(legacy.result.paramValues).toEqual(params);
      expect(JSON.stringify(structured.result)).toBe(JSON.stringify(legacy.result));
    },
  );

  it("带离场单与限价入场的样例（SIGLA-1873）", async () => {
    // RSI 下穿超卖：在收盘价下方 0.5% 挂限价买；3% 止损 / 6% 止盈的括号单，外加涨 3% 后启动的 2% 追踪止损。
    const rsiWithExits: CompiledScript = ({ input, ta, strategy, close }) => {
      const rsi = ta.rsi(close, input.int("RSI length", 14));
      if (ta.crossunder(rsi, input.float("Oversold level", 35))) {
        const price = close.at(0);
        strategy.entry("long", "long", {
          qty: 50,
          qty_type: "percent_of_equity",
          limit: price * 0.995,
          reason: "RSI dip, bid 0.5% below close",
        });
        strategy.exit("bracket", "long", {
          stop: price * 0.97,
          limit: price * 1.06,
          reason: "3% stop / 6% target",
        });
        strategy.exit("trail", "long", {
          trail_offset: price * 0.02,
          trail_price: price * 1.03,
          reason: "2% trail after +3%",
        });
      }
    };
    const outcome = await backtestSample(rsiWithExits, 2);
    if (!outcome.ok) throw new Error(outcome.error.message);
    const triggers = new Set(outcome.result.fills.map((fill) => fill.trigger));
    expect(triggers.has("limit")).toBe(true);
    expect(
      triggers.has("stop") || triggers.has("take_profit") || triggers.has("trailing_stop"),
    ).toBe(true);
    await expect(`${JSON.stringify(outcome.result, null, 2)}\n`).toMatchFileSnapshot(
      "./__golden__/rsi-with-exits.btc-4h-2025q1.json",
    );
  });

  it("加仓与按比例减仓的样例（SIG-205）", async () => {
    // RSI 下穿 40 开多四成权益（止损 10%）；持仓中再下穿 30 加三成；上穿 60 先平一半，上穿 70 全平。
    const scaling: CompiledScript = ({ input, ta, strategy, close }) => {
      const rsi = ta.rsi(close, input.int("RSI length", 14));
      const dip = ta.crossunder(rsi, input.float("Buy below", 40));
      const deeper = ta.crossunder(rsi, input.float("Add below", 30));
      const recovered = ta.crossover(rsi, input.float("Trim above", 60));
      const overbought = ta.crossover(rsi, input.float("Exit above", 70));
      if (overbought) strategy.close("dip", { reason: "RSI overbought" });
      else if (recovered) strategy.close("dip", { qty_percent: 50, reason: "Take half off" });
      else if (deeper) strategy.add("dip", { qty: 30, reason: "Average down" });
      else if (dip) {
        strategy.entry("dip", "long", { qty: 40, reason: "RSI dip" });
        strategy.exit("stop", "dip", { stop: close.at(0) * 0.9, reason: "10% stop" });
      }
    };
    const outcome = await backtestSample(scaling, 3);
    if (!outcome.ok) throw new Error(outcome.error.message);
    const reasons = new Set(outcome.result.fills.map((fill) => fill.reason));
    expect(reasons.has("Average down")).toBe(true);
    expect(reasons.has("Take half off")).toBe(true);
    await expect(`${JSON.stringify(outcome.result, null, 2)}\n`).toMatchFileSnapshot(
      "./__golden__/scale-in-out.btc-4h-2025q1.json",
    );
  });

  it("高杠杆被强平的样例（SIGLA-1874）：40x、名义价值 = 权益 × 40 追多", async () => {
    // 维持保证金率 1.25%（40x 档）：满仓 40x 时价格逆向走约 1.2% 就被强平；lot 截断未占用的现金保留。
    const allInLong: CompiledScript = ({ input, ta, strategy, close }) => {
      const fast = ta.ema(close, input.int("Fast EMA length", 12));
      const slow = ta.ema(close, input.int("Slow EMA length", 26));
      if (ta.crossover(fast, slow)) {
        strategy.entry("long", "long", {
          qty: 4000,
          qty_type: "percent_of_equity",
          reason: "EMA cross up, 40x all in",
        });
      }
      if (ta.crossunder(fast, slow)) strategy.close("long", { reason: "EMA cross down" });
    };
    const outcome = await backtestSample(allInLong, 40);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.result.summary.liquidations).toBe(1);
    expect(outcome.result.trades.at(-1)?.exitTrigger).toBe("liquidation");
    expect(outcome.result.summary.finalEquity).toBe("0.000027");
    await expect(`${JSON.stringify(outcome.result, null, 2)}\n`).toMatchFileSnapshot(
      "./__golden__/ema-all-in-40x-liquidated.btc-4h-2025q1.json",
    );
  });

  it("逐仓压力样例：EMA 模板、40x、名义 = 权益，强平后仍继续交易", async () => {
    const outcome = await backtestTemplate("ema-trend", 40);
    if (!outcome.ok) throw new Error(outcome.error.message);
    const firstLiquidation = outcome.result.trades.find(
      (trade) => trade.exitTrigger === "liquidation",
    );
    if (firstLiquidation === undefined) throw new Error("no liquidation");
    expect(outcome.result.summary.liquidations).toBe(17);
    expect(
      outcome.result.fills.some(
        (fill) => fill.action === "open" && fill.time > firstLiquidation.exitTime,
      ),
    ).toBe(true);
    await expect(`${JSON.stringify(outcome.result, null, 2)}\n`).toMatchFileSnapshot(
      "./__golden__/ema-trend-40x-isolated.btc-4h-2025q1.json",
    );
  });

  it.each([3, 40])("确定性：%ix 同一个回测跑两遍，结果逐字节相同", async (leverage) => {
    const first = JSON.stringify(await backtestTemplate("ema-trend", leverage));
    const second = JSON.stringify(await backtestTemplate("ema-trend", leverage));
    expect(second).toBe(first);
  });
});
