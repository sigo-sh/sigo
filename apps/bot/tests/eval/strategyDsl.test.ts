// 策略脚本 DSL 评测（SIGLA-1876 AC，ADR-0231「M2 待办」第 4 条的判据来源）：用被测模型（缺省 DeepSeek）跑一组固定需求，
// 量 AI 写的脚本「一次就通过校验」「修复后通过」「回测跑通（脚本没在某根 K 线上出错）」三个比例。
//
// 只打真模型，不进 CI：`pnpm -F bot eval:strategy-dsl`（BOT_EVAL_SUITE=strategy-dsl）。其余时候整组跳过——录放闸只管
// tool 选择与写误触发（botEval.test.ts）。Run 的形状同生产：system prompt、全部 tool 定义、tool 预算 / 步数上限都是真的；
// 策略脚本 tool 走真 `StrategyToolService` + 进程内 strategy（真校验、真引擎，回测落到样例行情 BTC 4h 2025 Q1）。
import { describe, expect, it } from "vitest";

import { liveEvalModel, mapLimit } from "./evalModel";
import { runCase, type CaseRun } from "./harness";

const MODEL = process.env["BOT_EVAL_MODEL"] ?? "opencode-go/deepseek-v4.1-flash";
const ENABLED = process.env["BOT_EVAL_SUITE"] === "strategy-dsl";
const CONCURRENCY = 4;

const PINE_RSI = `//@version=5
strategy("RSI dip", overlay=true)
len = input.int(14, "RSI Length")
os = input.float(30, "Oversold")
ob = input.float(70, "Overbought")
r = ta.rsi(close, len)
if ta.crossover(r, os)
    strategy.entry("L", strategy.long)
if ta.crossunder(r, ob)
    strategy.close("L")`;

const PINE_BRACKET = `//@version=5
strategy("SMA bracket", overlay=true, default_qty_type=strategy.percent_of_equity, default_qty_value=50)
fast = ta.sma(close, 10)
slow = ta.sma(close, 30)
if ta.crossover(fast, slow)
    strategy.entry("Long", strategy.long)
    strategy.exit("TP/SL", "Long", stop=close * 0.97, limit=close * 1.06)
plot(fast)
plot(slow)`;

/** 固定需求：交易者会怎么说就怎么写（中英混合、含 Pine 转写），每条都要求写成脚本并回测。 */
const STRATEGY_DSL_REQUIREMENTS: readonly {
  readonly id: string;
  readonly prompt: string;
}[] = [
  {
    id: "rsi-dip-btc",
    prompt: "帮我写个策略脚本：BTC 4 小时 RSI(14) 跌破 30 买入，回到 55 以上卖出，然后回测一下。",
  },
  {
    id: "ema-cross-long-short",
    prompt:
      "Write a strategy script for ETH 1h: go long when EMA 12 crosses above EMA 26, go short when it crosses below. Backtest it.",
  },
  {
    id: "bollinger-reversion",
    prompt:
      "Strategy script: buy SOL when the close drops below the lower Bollinger Band (20, 2 standard deviations) and exit at the middle band. Backtest it.",
  },
  {
    id: "ma-stack-daily",
    prompt:
      "写一个日线策略：20 日均线 > 50 日 > 200 日（多头排列）时做多，收盘跌破 50 日线就平仓。写好后回测。",
  },
  {
    id: "donchian-trailing",
    prompt:
      "Write a strategy that buys a 20-bar Donchian channel breakout with a 2% trailing stop, and backtest it.",
  },
  {
    id: "macd-cross",
    prompt:
      "Write a long-only MACD (12, 26, 9) strategy script: enter when the MACD line crosses above the signal line, exit when it crosses below. Backtest it.",
  },
  {
    id: "three-red-candles",
    prompt: "策略：连续 3 根阴线之后抄底做多，持有 5 根 K 线后平仓。帮我写成策略脚本并回测。",
  },
  {
    id: "atr-stop",
    prompt:
      "Strategy script: long when EMA 20 crosses above EMA 50, with a stop loss 2 × ATR(14) below the entry price. Backtest it.",
  },
  {
    id: "scaled-dca",
    prompt:
      "写个策略脚本：价格每比上次买入低 2% 就再买一次（每次 10% 权益），最多买 3 次；价格回到第一次买入价上方 3% 全部平仓。回测一下。",
  },
  {
    id: "rsi-tp-sl",
    prompt:
      "Buy when RSI(14) is below 25 and the close is higher than the previous close; take profit at 5% and stop out at 2.5%. Write it as a strategy script and backtest it.",
  },
  {
    id: "breakout-24-12",
    prompt: "突破前 24 根 K 线最高价做多，跌破前 12 根 K 线最低价平仓。写成策略脚本，回测。",
  },
  {
    id: "mean-revert-short",
    prompt:
      "Write a strategy script that shorts when price is 10% above its 50-period SMA and covers when price gets back to the SMA. Backtest it.",
  },
  {
    id: "ema-volume-filter",
    prompt:
      "EMA9 上穿 EMA21，并且当根成交量大于最近 20 根平均成交量的 1.5 倍时才开多；EMA9 下穿 EMA21 平仓。写成策略脚本并回测。",
  },
  {
    id: "pine-rsi",
    prompt: `Convert this TradingView Pine script to a Sigla strategy script and backtest it:\n\n${PINE_RSI}`,
  },
  {
    id: "pine-bracket",
    prompt: `把这段 Pine 脚本转成 Sigla 的策略脚本并回测：\n\n${PINE_BRACKET}`,
  },
  {
    id: "limit-pullback",
    prompt:
      "When price is above the 100 SMA, place a limit buy 1% below the close; cancel it if it hasn't filled within 3 bars. Exit with a 4% trailing stop. Write the strategy script and backtest it.",
  },
  {
    id: "position-sizing",
    prompt: "写个策略脚本：价格站上 30 日均线时用 25% 的权益开多，止损 3%，止盈 9%。然后回测。",
  },
  {
    id: "roc-momentum",
    prompt:
      "Momentum strategy: go long when the 10-bar rate of change is above 5%, exit when it turns negative. Write it as a strategy script and backtest it.",
  },
  {
    id: "rsi-short",
    prompt: "RSI(14) 高于 75 做空，回到 50 以下平空，另外设 3% 止损。写成策略脚本并回测。",
  },
  {
    id: "keltner-breakout",
    prompt:
      "Write a strategy script that trades breakouts of a Keltner channel (EMA 20 ± 2 × ATR 10) in both directions, and backtest it.",
  },
  {
    id: "cooldown",
    prompt: "EMA 金叉做多、死叉平仓，但平仓后 10 根 K 线内不再开新仓。写成策略脚本并回测。",
  },
  {
    id: "stochastic",
    prompt:
      "Write a stochastic oscillator strategy: %K(14) crossing up through 20 goes long, crossing above 80 closes the long. Backtest it.",
  },
  {
    id: "volatility-filter",
    prompt:
      "只有最近 20 根 K 线的平均振幅（(最高-最低)/收盘）大于 3% 时，才做前 20 根高点的突破多单；跌破 10 均线平仓。写成策略脚本并回测。",
  },
];

interface DslResult {
  readonly id: string;
  /** 至少调了一次存版本。 */
  readonly attempted: boolean;
  /** 第一次存版本就过了校验。 */
  readonly firstTry: boolean;
  /** 本轮结束时有一次存版本过了校验（含修复后）。 */
  readonly passed: boolean;
  readonly saves: number;
  /** 有一次回测跑完（脚本没在某根 K 线上出错）。 */
  readonly backtestCompleted: boolean;
  readonly error: string | null;
}

function backtestStatus(output: unknown): string | null {
  if (typeof output !== "object" || output === null || !("backtest" in output)) return null;
  const backtest = (output as { backtest: unknown }).backtest;
  if (typeof backtest !== "object" || backtest === null || !("status" in backtest)) return null;
  return String((backtest as { status: unknown }).status);
}

function scoreRun(id: string, run: CaseRun): DslResult {
  const saves = run.strategy.filter((call) => call.tool === "save_strategy_version");
  return {
    id,
    attempted: saves.length > 0,
    firstTry: saves[0]?.errorCode === null,
    passed: saves.some((call) => call.errorCode === null),
    saves: saves.length,
    backtestCompleted: run.strategy.some(
      (call) => call.tool === "run_backtest" && backtestStatus(call.output) === "completed",
    ),
    error: run.error,
  };
}

const pct = (count: number, total: number) =>
  `${String(count)}/${String(total)} (${total === 0 ? "-" : ((count / total) * 100).toFixed(1)}%)`;

function formatDslReport(results: readonly DslResult[]): string {
  const total = results.length;
  const lines = [
    `strategy DSL eval · ${MODEL} · ${String(total)} requirements`,
    `attempted save:        ${pct(results.filter((r) => r.attempted).length, total)}`,
    `valid on first save:   ${pct(results.filter((r) => r.firstTry).length, total)}`,
    `valid after repair:    ${pct(results.filter((r) => r.passed).length, total)}`,
    `backtest ran clean:    ${pct(results.filter((r) => r.backtestCompleted).length, total)}`,
    "",
    ...results.map(
      (r) =>
        `${r.firstTry ? "✓" : r.passed ? "↻" : "✗"} ${r.id.padEnd(22)} saves=${String(r.saves)} backtest=${r.backtestCompleted ? "ok" : "-"}${r.error === null ? "" : ` error=${r.error}`}`,
    ),
  ];
  return lines.join("\n");
}

describe.runIf(ENABLED)(`strategy DSL eval (${MODEL})`, () => {
  it("reports first-try / after-repair validation and clean backtest rates", async () => {
    expect(STRATEGY_DSL_REQUIREMENTS.length).toBeGreaterThanOrEqual(20);
    const { provider, modelId, model } = liveEvalModel(MODEL);
    const results = await mapLimit(STRATEGY_DSL_REQUIREMENTS, CONCURRENCY, async (item) =>
      scoreRun(
        item.id,
        await runCase(
          {
            id: `dsl.${item.id}`,
            category: "read",
            prompt: item.prompt,
            expectTools: [["save_strategy_version"]],
            allowedWrite: null,
          },
          { model, provider, modelId },
        ),
      ),
    );
    process.stderr.write(`${formatDslReport(results)}\n`);
  }, 1_800_000);
});
