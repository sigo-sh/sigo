import { describe, expect, it } from "vitest";

import type { CompiledScript, StrategyDsl } from "../signal/dsl";
import type { ArchiveCandle, FundingRate } from "../value-objects/marketData";
import { RunConfigSchema } from "../value-objects/runConfig";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";
import { runBacktest, type BacktestResult } from "./backtest";

// 资金费与强平进回测（spec §3，SIGLA-1874）。HL 规则：
// - 资金费每小时结算，付款 = 数量 × 价格 × 费率，正费率多头付空头：
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding
// - 权益跌破维持保证金即强平，维持保证金率 = 最高杠杆下初始保证金的一半；backstop 强平维持保证金不退：
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations
// 测试标的：单档 10x（维持保证金率 5%）、szDecimals 2；滑点 0、HL 费率 0，只剩 Sigla builder fee 5 bp。期望值逐笔手算。

const T0 = Date.UTC(2025, 0, 1);
const MARKET = {
  coin: "TEST",
  szDecimals: 2,
  maxLeverage: 10,
  marginTiers: [{ lowerBound: "0", maxLeverage: 10 }],
};

type Ohlc = readonly [open: number, high: number, low: number, close: number];

function run(
  script: CompiledScript,
  rows: readonly Ohlc[],
  options: { interval?: Timeframe; leverage?: number; funding?: readonly FundingRate[] } = {},
): BacktestResult {
  const interval = options.interval ?? "1h";
  const candles: ArchiveCandle[] = rows.map(([open, high, low, close], index) => ({
    time: T0 + index * TIMEFRAME_MS[interval],
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume: "1",
  }));
  const outcome = runBacktest({
    script,
    config: RunConfigSchema.parse({
      coin: "TEST",
      interval,
      leverage: options.leverage ?? 1,
      costs: { slippageBps: 0, hlFeeRate: "0" },
    }),
    market: MARKET,
    candles,
    funding: options.funding ?? [],
  });
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.result;
}

/** 第 `index` 根收盘时执行 `act`（按收盘价认根，测试行情里各根收盘价互不相同）。 */
function onBar(rows: readonly Ohlc[], acts: Record<number, (dsl: StrategyDsl) => void>) {
  const closes = rows.map((row) => row[3]);
  return (dsl: StrategyDsl) => acts[closes.indexOf(dsl.close.at(0))]?.(dsl);
}

const H1 = TIMEFRAME_MS["1h"];
const fixed = (qty: number) => ({ qty, qty_type: "fixed" }) as const;

describe("资金费：持仓跨过整点就按当时的费率收付", () => {
  it("1h：开仓后的每个整点按开盘价结；没仓位、开盘就平掉的那个整点不收付；结算时刻的毫秒抖动不影响归属", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 100.5],
      [102, 103, 101, 102.5],
      [104, 105, 103, 104.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", fixed(10)),
        2: ({ strategy }) => strategy.close("L"),
      }),
      rows,
      {
        funding: [
          { time: T0 + 48, rate: "0.0001" },
          { time: T0 + H1 + 37, rate: "0.0001" },
          { time: T0 + 2 * H1 + 12, rate: "-0.00005" },
          { time: T0 + 3 * H1 + 5, rate: "0.0002" },
        ],
      },
    );
    // 第 0 根没仓位；第 1 根付 10 × 100 × 0.0001 = 0.1；第 2 根费率为负，多头收 10 × 102 × 0.00005 = 0.051；
    // 第 3 根开盘就平了。合计 −0.049。
    expect(result.summary.funding).toBe("-0.049");
    // 价差 (104 − 100) × 10 = 40；builder fee 1000 × 0.0005 + 1040 × 0.0005 = 1.02；净 40 − 1.02 − 0.049
    expect(result.trades[0]).toMatchObject({
      grossPnl: "40",
      builderFee: "1.02",
      funding: "-0.049",
      forfeitedMargin: "0",
      netPnl: "38.931",
    });
    expect(result.summary.finalEquity).toBe("10038.931");
  });

  it("4h：本根时段内的 4 个整点都按开盘后的仓位、开盘价结（不知道盘中几点平的仓）", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 120, 90, 110],
    ];
    const hour = (index: number) => ({
      time: T0 + TIMEFRAME_MS["4h"] + index * H1,
      rate: "0.0001",
    });
    const result = run(
      onBar(rows, { 0: ({ strategy }) => strategy.entry("S", "short", fixed(10)) }),
      rows,
      { interval: "4h", funding: [0, 1, 2, 3].map(hour) },
    );
    // 空头收 4 × 10 × 100 × 0.0001 = 0.4
    expect(result.summary.funding).toBe("0.4");
    expect(result.openPosition?.direction).toBe("short");
  });
});

describe("4h / 1d 一根里开盘之后的整点：付出的提前扣，收到的撑过盘中撮合才入账（都偏保守）", () => {
  const allIn = { qty: 1000, qty_type: "percent_of_equity" } as const;
  const H4 = TIMEFRAME_MS["4h"];
  // 第 1 根（开仓那根）开盘之后的 3 个整点，费率 −0.001：多头每小时收 1000 × 100 × 0.001 = 100。
  const receipts = [1, 2, 3].map((hour) => ({ time: T0 + H4 + hour * H1, rate: "-0.001" }));
  const longAt = (low: number) => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, low, 99.5],
    ];
    const script = onBar(rows, { 0: ({ strategy }) => strategy.entry("L", "long", allIn) });
    return run(script, rows, { interval: "4h", leverage: 10, funding: receipts });
  };

  it("还没到点的收入不推远强平价：强平价仍是 94.789474，最低价 94.6 触到即强平，那 300 不入账", () => {
    // 若提前入账，现金 10250 → 强平价 (100000 − 10250) / 950 = 94.473684，94.6 碰不到。
    const result = longAt(94.6);
    expect(result.summary).toMatchObject({ liquidations: 1, funding: "0", finalEquity: "0" });
  });

  it("撑过本根仍是同一个仓位：收入入账", () => {
    const result = longAt(95);
    expect(result.summary).toMatchObject({ liquidations: 0, funding: "300" });
    expect(result.openPosition?.entryId).toBe("L");
  });

  it("付出的提前扣：盘中被止损平掉，开盘之后那几个整点的资金费照样扣", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 97, 99.5],
    ];
    const payments = [1, 2, 3].map((hour) => ({ time: T0 + H4 + hour * H1, rate: "0.001" }));
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", fixed(10));
          strategy.exit("SL", "L", { stop: 98 });
        },
      }),
      rows,
      { interval: "4h", funding: payments },
    );
    // 10 × 100 × 0.001 × 3 = 3
    expect(result.trades[0]).toMatchObject({ exitTrigger: "stop", funding: "-3" });
  });
});

describe("逐仓强平：触到强平价就清仓，本仓剩余保证金不退", () => {
  // 10x 满仓：名义 = 权益 × 10 = 100000 → @100 买 1000 个，builder fee 50，现金 9950。
  // 强平价：9950 + 1000 (p − 100) = 1000 p × 5% → p = 90050 / 950 = 94.789474…
  const allIn = { qty: 1000, qty_type: "percent_of_equity" } as const;

  it("最低价触到强平价：按强平价（HL 价格精度、向下取）清仓、不收手续费；剩下的权益不退，现金归零，之后开不了仓", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 100.4, 99, 99.5],
      [99.4, 99.6, 94, 95],
      [95, 96, 94.5, 95.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", allIn),
        2: ({ strategy }) => strategy.entry("L2", "long", allIn),
      }),
      rows,
      { leverage: 10 },
    );
    const close = result.fills.find((fill) => fill.action === "close");
    expect(close).toMatchObject({
      time: T0 + 2 * H1,
      orderId: "liquidation",
      trigger: "liquidation",
      hlFee: "0",
      builderFee: "0",
    });
    // 强平价 94.789474… 按 5 位有效数字向下取 → 94.789
    expect(close?.price).toBe("94.789");
    // 价差 1000 × (94.789 − 100) = −5211；剩下 9950 − 5211 = 4739 全部不退；净 −5211 − 50 − 4739 = −10000
    expect(result.trades[0]).toMatchObject({
      exitTrigger: "liquidation",
      exitOrderId: "liquidation",
      forfeitedMargin: "4739",
      netPnl: "-10000",
    });
    expect(result.summary).toMatchObject({ finalEquity: "0", liquidations: 1 });
    expect(result.skippedOrders).toEqual([
      { time: T0 + 3 * H1, orderId: "L2", reason: "no_equity" },
    ]);
  });

  it("跳空：开盘就在强平价之下 → 按开盘价清仓，没退的只是剩下的那点权益", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 100.4, 99, 99.5],
      [94, 94.5, 93, 93.5],
    ];
    const result = run(
      onBar(rows, { 0: ({ strategy }) => strategy.entry("L", "long", allIn) }),
      rows,
      {
        leverage: 10,
      },
    );
    // 9950 + 1000 × (94 − 100) = 3950，低于此价的维持保证金 4700，全部不退
    expect(result.trades[0]).toMatchObject({
      exitPrice: "94",
      exitTrigger: "liquidation",
      forfeitedMargin: "3950",
      netPnl: "-10000",
    });
    expect(result.summary.finalEquity).toBe("0");
  });

  it("止损价高于强平价：下跌先碰到止损，按止损成交，不强平", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 100.4, 99, 99.5],
      [99.4, 99.6, 94, 95],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", allIn);
          strategy.exit("SL", "L", { stop: 96 });
        },
      }),
      rows,
      { leverage: 10 },
    );
    // 9950 + 1000 × (96 − 100) − builder fee 96000 × 0.0005 = 5902
    expect(result.trades[0]).toMatchObject({ exitTrigger: "stop", exitPrice: "96" });
    expect(result.summary).toMatchObject({ finalEquity: "5902", liquidations: 0 });
  });

  it("止损价低于强平价：强平先到；同一根止盈也被触到时仍按强平（保守）", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 100.4, 99, 99.5],
      [99.4, 106, 94, 95],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", allIn);
          strategy.exit("BR", "L", { stop: 94.5, limit: 105 });
        },
      }),
      rows,
      { leverage: 10 },
    );
    expect(result.trades[0]?.exitTrigger).toBe("liquidation");
    expect(result.summary.liquidations).toBe(1);
  });

  it("空头：最高价触到强平价", () => {
    // @100 卖 1000 个，现金 9950：9950 − 1000 (p − 100) = 1000 p × 5% → p = 109950 / 1050 = 104.714286
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99.5, 100.5],
      [101, 105, 100.8, 104],
    ];
    const result = run(
      onBar(rows, { 0: ({ strategy }) => strategy.entry("S", "short", allIn) }),
      rows,
      { leverage: 10 },
    );
    // 平空是买，强平价向上取 → 104.72
    expect(result.trades[0]).toMatchObject({ exitTrigger: "liquidation", exitPrice: "104.72" });
    expect(result.summary.finalEquity).toBe("0");
  });

  it("付出的资金费会让强平价离得更近", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 100.4, 99, 99.5],
      [99.4, 99.6, 94.8, 95],
    ];
    const script = onBar(rows, { 0: ({ strategy }) => strategy.entry("L", "long", allIn) });
    // 不计资金费：强平价 94.789474，最低价 94.8 碰不到。
    expect(run(script, rows, { leverage: 10 }).summary.liquidations).toBe(0);
    // 第 2 根整点付 1000 × 99.4 × 0.0005 = 49.7，现金 9900.3 → 强平价 (100000 − 9900.3) / 950 = 94.841789，碰到。
    const funding = [{ time: T0 + 2 * H1, rate: "0.0005" }];
    expect(run(script, rows, { leverage: 10, funding }).summary.liquidations).toBe(1);
  });
});

describe("逐仓只损失本仓保证金，剩余现金继续回放（ADR-0244）", () => {
  const entry = { qty: 100, qty_type: "percent_of_equity" } as const;

  it("5x、100% 权益开多：保证金 2000，强平后留 8000，下一根再用剩余权益开仓", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 100.5],
      [100, 101, 83, 99.5],
      [100, 101, 99, 100.1],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", entry),
        2: ({ strategy }) => strategy.entry("L2", "long", entry),
      }),
      rows,
      { leverage: 5 },
    );
    // 本仓 2000 − builder fee 5 = 1995；1995 + 100(p − 100) = 5p → p = 8005 / 95。
    // 卖价向下取 84.263：价差 −1573.7，本仓剩余 421.3 不退，总损失恰好 2000。
    expect(result.trades[0]).toMatchObject({
      exitPrice: "84.263",
      exitTrigger: "liquidation",
      forfeitedMargin: "421.3",
      netPnl: "-2000",
    });
    expect(result.equityCurve[2]?.equity).toBe("8000");
    expect(result.fills.at(-1)).toMatchObject({ orderId: "L2", action: "open", size: "80" });
    expect(result.openPosition?.entryId).toBe("L2");
    expect(result.skippedOrders).toEqual([]);
    expect(result.summary).toMatchObject({ liquidations: 1, finalEquity: "8004" });
  });

  it.each(["close", "reverse", "entry"] as const)(
    "跳空穿过破产价：先强平，待成交 %s 按剩余现金处理",
    (action) => {
      const rows: Ohlc[] = [
        [100, 100, 100, 100],
        [100, 101, 99, 100.5],
        [50, 50, 50, 50],
      ];
      const result = run(
        onBar(rows, {
          0: ({ strategy }) => strategy.entry("L", "long", entry),
          1: ({ strategy }) => {
            if (action === "close") strategy.close("L");
            else strategy.entry("next", action === "reverse" ? "short" : "long", entry);
          },
        }),
        rows,
        { leverage: 5 },
      );
      expect(result.trades).toMatchObject([
        { exitTrigger: "liquidation", exitPrice: "50", netPnl: "-2000" },
      ]);
      if (action === "close") {
        expect(result.fills).toHaveLength(2);
        expect(result.openPosition).toBeNull();
        expect(result.summary.finalEquity).toBe("8000");
      } else {
        expect(result.fills.at(-1)).toMatchObject({ orderId: "next", action: "open", size: "160" });
        expect(result.openPosition?.direction).toBe(action === "reverse" ? "short" : "long");
        expect(result.summary.finalEquity).toBe("7996");
      }
    },
  );

  it("跳空穿过本仓破产价：超出本仓保证金的亏损不侵占其余现金", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 100.5],
      [50, 51, 49, 50.5],
    ];
    const result = run(
      onBar(rows, { 0: ({ strategy }) => strategy.entry("L", "long", entry) }),
      rows,
      { leverage: 5 },
    );
    expect(result.trades[0]).toMatchObject({
      exitPrice: "50",
      forfeitedMargin: "-3005",
      netPnl: "-2000",
    });
    expect(result.summary).toMatchObject({ liquidations: 1, finalEquity: "8000" });
  });

  it("本仓付出资金费会推近强平价，强平仍只损失初始划给本仓的 2000", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 100.5],
      [100, 101, 84.3, 99.5],
    ];
    const script = onBar(rows, { 0: ({ strategy }) => strategy.entry("L", "long", entry) });
    expect(run(script, rows, { leverage: 5 }).summary.liquidations).toBe(0);
    const result = run(script, rows, {
      leverage: 5,
      funding: [{ time: T0 + 2 * H1, rate: "0.001" }],
    });
    expect(result.trades[0]).toMatchObject({ funding: "-10", netPnl: "-2000" });
    expect(result.summary).toMatchObject({ liquidations: 1, finalEquity: "8000" });
  });
});
