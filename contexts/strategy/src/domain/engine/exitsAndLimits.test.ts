import { describe, expect, it } from "vitest";

import type { CompiledScript, StrategyDsl } from "../signal/dsl";
import type { ArchiveCandle } from "../value-objects/marketData";
import { RunConfigSchema } from "../value-objects/runConfig";
import { runBacktest, type BacktestResult } from "./backtest";

// 离场单与限价单的成交规则（spec §3，SIGLA-1873）。价格都在 100 附近、szDecimals = 2（价格最多 4 位小数、5 位有效数字），
// 滑点默认 0，期望值逐笔手算。

const H1 = 3_600_000;
const T0 = Date.UTC(2025, 0, 1);
const MARKET = {
  coin: "TEST",
  szDecimals: 2,
  maxLeverage: 10,
  marginTiers: [{ lowerBound: "0", maxLeverage: 10 }],
};

type Ohlc = readonly [open: number, high: number, low: number, close: number];

function candles(rows: readonly Ohlc[]): ArchiveCandle[] {
  return rows.map(([open, high, low, close], index) => ({
    time: T0 + index * H1,
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume: "1",
  }));
}

function run(script: CompiledScript, rows: readonly Ohlc[], slippageBps = 0): BacktestResult {
  const outcome = runBacktest({
    script,
    config: RunConfigSchema.parse({
      coin: "TEST",
      interval: "1h",
      leverage: 1,
      costs: { slippageBps },
    }),
    market: MARKET,
    candles: candles(rows),
    funding: [],
  });
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.result;
}

/** 第 `index` 根收盘时执行 `act`（按收盘价认根，测试行情里各根收盘价互不相同）。 */
function onBar(rows: readonly Ohlc[], acts: Record<number, (dsl: StrategyDsl) => void>) {
  const closes = rows.map((row) => row[3]);
  return (dsl: StrategyDsl) => acts[closes.indexOf(dsl.close.at(0))]?.(dsl);
}

const at = (index: number) => T0 + index * H1;
const exitsOf = (result: BacktestResult) =>
  result.fills
    .filter((fill) => fill.action === "close")
    .map(({ time, price, trigger, orderId, reason }) => ({
      time,
      price,
      trigger,
      orderId,
      reason,
    }));

const LONG_1 = { qty: 1, qty_type: "fixed" } as const;

describe("止损 / 止盈", () => {
  it("多头止损：最低价触到止损价，按止损价成交，带 reason", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [99, 99, 94, 96],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("SL", "L", { stop: 95, reason: "stop hit" });
        },
      }),
      rows,
    );
    expect(exitsOf(result)).toEqual([
      { time: at(2), price: "95", trigger: "stop", orderId: "SL", reason: "stop hit" },
    ]);
    expect(result.trades[0]).toMatchObject({ exitTrigger: "stop", exitReason: "stop hit" });
  });

  it("追踪止损遇跳空：按开盘价成交", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 110, 99, 109],
      [100, 101, 99, 100.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("TS", "L", { trail_offset: 5 });
        },
      }),
      rows,
    );
    // 追踪止损 105，第 2 根开盘 100 已在其下 → 按开盘 100
    expect(exitsOf(result).map(({ price, trigger }) => [price, trigger])).toEqual([
      ["100", "trailing_stop"],
    ]);
  });

  it("跳空越过止损价：按开盘价成交（不会好于开盘）", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [93, 94, 90, 92],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("SL", "L", { stop: 95 });
        },
      }),
      rows,
    );
    expect(exitsOf(result).map((fill) => fill.price)).toEqual(["93"]);
  });

  it("多头止盈：最高价触到止盈价，按止盈价成交；有利跳空也只按止盈价", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [107, 108, 106, 107.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("TP", "L", { limit: 105 });
        },
      }),
      rows,
    );
    expect(exitsOf(result)).toEqual([
      { time: at(2), price: "105", trigger: "take_profit", orderId: "TP", reason: null },
    ]);
  });

  it("同一根里止损与止盈都触到：先算止损", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [100, 106, 94, 100.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("B", "L", { stop: 95, limit: 105 });
        },
      }),
      rows,
    );
    expect(exitsOf(result).map(({ price, trigger }) => [price, trigger])).toEqual([["95", "stop"]]);
  });

  it("触发价加滑点，再按 HL 价格规则向对用户不利的方向取整", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [99, 99, 94, 96],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("SL", "L", { stop: 95 });
        },
      }),
      rows,
      100,
    );
    // 开仓 100 × 1.01 = 101；止损 95 × 0.99 = 94.05
    expect(result.fills.map((fill) => fill.price)).toEqual(["101", "94.05"]);
  });

  it("空头止损：最高价触到止损价成交；跳空按开盘价", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 99.5],
      [101, 106, 100, 104],
      [107, 108, 106, 107.5],
    ];
    const script = (stop: number) =>
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("S", "short", LONG_1);
          strategy.exit("SL", "S", { stop });
        },
      });
    expect(exitsOf(run(script(105), rows)).map((fill) => fill.price)).toEqual(["105"]);
    expect(
      exitsOf(run(script(106.5), rows.slice(0, 2).concat([rows[3]!]))).map((f) => f.price),
    ).toEqual(["107"]);
  });

  it("多张离场单同时触到：止损取先碰到的较高者", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [99, 99, 94, 96],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("far", "L", { stop: 95 });
          strategy.exit("near", "L", { stop: 97 });
        },
      }),
      rows,
    );
    expect(exitsOf(result).map(({ price, orderId }) => [price, orderId])).toEqual([["97", "near"]]);
  });

  it("离场单跟仓位平掉后暂停，同一 entry id 再开仓时按原价位重新生效", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [104, 106, 103, 105.5],
      [104, 104.5, 103, 103.5],
      [104, 104.5, 90, 95],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("B", "L", { stop: 92, limit: 105 });
        },
        2: ({ strategy }) => strategy.entry("L", "long", LONG_1),
      }),
      rows,
    );
    // 第 2 根止盈 105 平仓；第 3 根开盘 104 重新开多，括号单重新生效；第 4 根跌到 90 → 止损 92
    expect(exitsOf(result).map(({ time, trigger, price }) => [time, trigger, price])).toEqual([
      [at(2), "take_profit", "105"],
      [at(4), "stop", "92"],
    ]);
  });

  it("限价单晚些成交也带着同时挂的括号单（离场单先挂着、开仓后生效）", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99.5, 100.5],
      [100, 100, 96, 97.5],
      [97, 97.5, 93, 94],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", { ...LONG_1, limit: 97 });
          strategy.exit("SL", "L", { stop: 95 });
        },
      }),
      rows,
    );
    expect(result.fills.map(({ time, trigger, price }) => [time, trigger, price])).toEqual([
      [at(2), "limit", "97"],
      [at(3), "stop", "95"],
    ]);
  });

  it("同 id 的离场单改挂到别的 entry：当前仓位上的旧挂载立即失效", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [101, 101.5, 100.5, 100.8],
      [100, 100, 90, 91],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("SL", "L", { stop: 95 });
        },
        2: ({ strategy }) => strategy.exit("SL", "other", { stop: 95 }),
      }),
      rows,
    );
    expect(exitsOf(result)).toEqual([]);
  });

  it("止盈与追踪止损也加滑点；一张单里止损与追踪止损取先碰到的", () => {
    const tpRows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [102, 106, 101, 103],
    ];
    const tp = run(
      onBar(tpRows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("TP", "L", { limit: 105 });
        },
      }),
      tpRows,
      100,
    );
    // 止盈 105 × 0.99 = 103.95
    expect(exitsOf(tp).map((fill) => fill.price)).toEqual(["103.95"]);

    const bothRows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 110, 99, 109],
      [109, 109, 90, 91],
    ];
    const both = run(
      onBar(bothRows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("X", "L", { stop: 95, trail_offset: 5 });
        },
      }),
      bothRows,
    );
    // 第 1 根把追踪极值推到 110 → 追踪止损 105 高于固定止损 95，第 2 根先碰到 105
    expect(exitsOf(both).map(({ price, trigger }) => [price, trigger])).toEqual([
      ["105", "trailing_stop"],
    ]);
  });

  it("A 单止损与 B 单止盈同根触到：先止损", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 99, 101],
      [100, 106, 94, 100.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("TP", "L", { limit: 105 });
          strategy.exit("SL", "L", { stop: 95 });
        },
      }),
      rows,
    );
    expect(exitsOf(result).map(({ orderId, trigger }) => [orderId, trigger])).toEqual([
      ["SL", "stop"],
    ]);
  });
});

describe("追踪止损", () => {
  it("止损价 = 生效以来最高价 − 距离；本根先用旧极值判断，再用本根高点推进", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 104, 99, 103],
      [103, 108, 100, 107],
      [107, 107, 102, 103.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("TS", "L", { trail_offset: 5, reason: "trail" });
        },
      }),
      rows,
    );
    // 第 1 根：止损 95（开仓价 100 − 5），低点 99 没触到 → 极值 104；第 2 根：止损 99，低点 100 没触到 → 极值 108；
    // 第 3 根：止损 103，低点 102 触到 → 103 成交
    expect(exitsOf(result)).toEqual([
      { time: at(3), price: "103", trigger: "trailing_stop", orderId: "TS", reason: "trail" },
    ]);
  });

  it("给了启动价：价格先到启动价才开始追踪，下一根生效", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 104, 92, 103],
      [104, 111, 103, 110],
      [110, 110, 105, 106.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("TS", "L", { trail_offset: 5, trail_price: 110 });
        },
      }),
      rows,
    );
    // 第 1 根低到 92 也不触发（还没启动）；第 2 根高点 111 ≥ 110 启动、极值 111；第 3 根止损 106，低点 105 → 106 成交
    expect(exitsOf(result).map(({ time, price }) => [time, price])).toEqual([[at(3), "106"]]);
  });
});

describe("空头", () => {
  it("空头止盈：最低价触到止盈价；空头追踪止损 = 最低价 + 距离", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 96, 97],
      [97, 98, 94, 94.5],
      [95, 99.5, 94.5, 99],
    ];
    const takeProfit = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("S", "short", LONG_1);
          strategy.exit("TP", "S", { limit: 95 });
        },
      }),
      rows,
    );
    expect(exitsOf(takeProfit).map(({ time, price, trigger }) => [time, price, trigger])).toEqual([
      [at(2), "95", "take_profit"],
    ]);
    const trailing = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("S", "short", LONG_1);
          strategy.exit("TS", "S", { trail_offset: 4 });
        },
      }),
      rows,
    );
    // 第 1 根把最低推到 96 → 止损 100；第 2 根高 98 没触到，最低推到 94 → 止损 98；第 3 根高 99.5 → 98 成交
    expect(exitsOf(trailing).map(({ time, price, trigger }) => [time, price, trigger])).toEqual([
      [at(3), "98", "trailing_stop"],
    ]);
  });

  it("空头限价入场：最高价穿过限价才成交", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 103, 99, 101],
      [101, 103.5, 100, 102],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("S", "short", { ...LONG_1, limit: 103 }),
      }),
      rows,
    );
    expect(
      result.fills.map(({ time, side, price, trigger }) => [time, side, price, trigger]),
    ).toEqual([[at(2), "sell", "103", "limit"]]);
  });
});

describe("限价单", () => {
  it("价格穿过限价才成交（只碰到不算），按限价成交、不加滑点，跨根一直挂着", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 97, 99],
      [99, 99, 96, 98],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", { ...LONG_1, limit: 97, reason: "dip" }),
      }),
      rows,
      100,
    );
    expect(result.fills).toEqual([
      expect.objectContaining({
        time: at(2),
        action: "open",
        price: "97",
        trigger: "limit",
        reason: "dip",
      }),
    ]);
  });

  it("同 id 的新单替换旧单；strategy.cancel 撤单", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 98, 99],
      [99, 99, 96, 98],
    ];
    const replaced = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", { ...LONG_1, limit: 97 }),
        1: ({ strategy }) => strategy.entry("L", "long", { ...LONG_1, limit: 95 }),
      }),
      rows,
    );
    const cancelled = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", { ...LONG_1, limit: 97 }),
        1: ({ strategy }) => strategy.cancel("L"),
      }),
      rows,
    );
    expect(replaced.fills).toEqual([]);
    expect(cancelled.fills).toEqual([]);
  });

  it("同一根最多成交一张限价入场单：反向的两张都被穿过，只成交先挂的那张", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 106, 94, 101],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", { ...LONG_1, limit: 95 });
          strategy.entry("S", "short", { ...LONG_1, limit: 105 });
        },
      }),
      rows,
    );
    expect(result.fills.map(({ orderId, price }) => [orderId, price])).toEqual([["L", "95"]]);
  });

  it("仓位已开时才挂的追踪止损，从挂单那根的收盘价起算", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 121, 99, 120],
      [120, 120.5, 104, 106],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => strategy.entry("L", "long", LONG_1),
        1: ({ strategy }) => strategy.exit("TS", "L", { trail_offset: 5 }),
      }),
      rows,
    );
    // 第 1 根收盘 120 挂上 → 止损 115（不是开仓价 100 − 5 = 95）；第 2 根低点 104 → 115 成交
    expect(exitsOf(result).map(({ time, price }) => [time, price])).toEqual([[at(2), "115"]]);
  });

  it("限价单本根开出的仓位，离场单从下一根起才判断", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 100, 95, 98],
      [97, 98, 95.5, 96.5],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", { ...LONG_1, limit: 97 });
          strategy.exit("SL", "L", { stop: 96 });
        },
      }),
      rows,
    );
    // 第 1 根低点 95 既穿过限价 97 也碰到止损 96，但只开仓；第 2 根才止损
    expect(result.fills.map(({ time, trigger, price }) => [time, trigger, price])).toEqual([
      [at(1), "limit", "97"],
      [at(2), "stop", "96"],
    ]);
  });
});

describe("下单参数校验", () => {
  const rows: Ohlc[] = [[100, 100, 100, 100]];
  const error = (script: CompiledScript) => {
    const outcome = runBacktest({
      script,
      config: RunConfigSchema.parse({ coin: "TEST", interval: "1h", leverage: 1 }),
      market: MARKET,
      candles: candles(rows),
      funding: [],
    });
    return outcome.ok ? null : outcome.error.message;
  };

  it("离场单至少要 stop / limit / trail_offset 之一；trail_price 要配 trail_offset；价位必须为正", () => {
    expect(error(({ strategy }) => strategy.exit("X", "L", {}))).toMatch(
      /give at least one of stop, limit, take_profit_tiers or trail_offset/,
    );
    expect(error(({ strategy }) => strategy.exit("X", "L", { stop: 1, trail_price: 2 }))).toMatch(
      /trail_price needs trail_offset/,
    );
    expect(error(({ strategy }) => strategy.entry("L", "long", { limit: -1 }))).toMatch(
      /limit must be a positive number/,
    );
  });
});

describe("分批止盈", () => {
  const signal = ({ strategy }: StrategyDsl) => {
    strategy.entry("L", "long", { qty: 1.01, qty_type: "fixed" });
    strategy.exit("exit", "L", {
      stop: 90,
      take_profit_tiers: [
        { limit: 120, qty_percent: 70 },
        { limit: 110, qty_percent: 30 },
      ],
    });
  };

  it("同根由近到远成交，最后一档吃掉向下取整的余量", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 102, 99, 101],
      [101, 125, 99, 121],
    ];
    const result = run(onBar(rows, { 0: signal }), rows);
    expect(
      result.fills
        .filter((fill) => fill.trigger === "take_profit")
        .map(({ price, size }) => [price, size]),
    ).toEqual([
      ["110", "0.3"],
      ["120", "0.71"],
    ]);
  });

  it("同根触及止损与多档止盈时先止损，平掉整仓", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 102, 99, 101],
      [101, 125, 89, 121],
    ];
    const result = run(onBar(rows, { 0: signal }), rows);
    expect(
      result.fills
        .filter((fill) => fill.action === "close")
        .map(({ trigger, price, size }) => [trigger, price, size]),
    ).toEqual([["stop", "90", "1.01"]]);
  });
  it("跳过低于 $10 的档，剩余数量仍由止损保护", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 101, 100, 101],
      [101, 123, 100, 120],
      [120, 121, 89, 95],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("L", "long", LONG_1);
          strategy.exit("X", "L", {
            stop: 90,
            take_profit_tiers: [
              { limit: 110, qty_percent: 5 },
              { limit: 120, qty_percent: 95 },
            ],
          });
        },
      }),
      rows,
    );
    expect(
      result.fills
        .filter((fill) => fill.action === "close")
        .map(({ price, size }) => [price, size]),
    ).toEqual([
      ["120", "0.95"],
      ["90", "0.05"],
    ]);
  });

  it("先成交的空头止盈档不复挂，主动加仓只重分剩余档和保留仓", () => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 102, 99, 101],
      [101, 102, 89, 95],
      [95, 96, 89, 94],
      [94, 94, 79, 80],
      [80, 81, 79, 81],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("S", "short", LONG_1);
          strategy.exit("tiers", "S", {
            take_profit_tiers: [
              { limit: 80, qty_percent: 40 },
              { limit: 90, qty_percent: 30 },
            ],
          });
        },
        2: ({ strategy }) => strategy.add("S", { qty: 0.7, qty_type: "fixed" }),
      }),
      rows,
    );
    expect(
      result.fills
        .filter((fill) => fill.trigger === "take_profit")
        .map(({ price, size }) => [price, size]),
    ).toEqual([
      ["90", "0.3"],
      ["80", "0.8"],
    ]);
  });
  it.each([
    { limit: undefined, trigger: "market" },
    { limit: 103, trigger: "limit" },
  ] as const)("同 ID 反手保留空仓新声明，旧仓先按 $trigger 平", ({ limit, trigger }) => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 102, 99, 101],
      [101, 104, 99, 102],
      [102, 104, 94, 96],
      [96, 130, 96, 120],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("pos", "long", LONG_1);
          strategy.exit("X", "pos", {
            stop: 85,
            take_profit_tiers: [{ limit: 140, qty_percent: 50 }],
          });
        },
        1: ({ strategy }) => {
          strategy.exit("X", "pos", {
            stop: 110,
            take_profit_tiers: [{ limit: 95, qty_percent: 40 }],
          });
          strategy.entry("pos", "short", { ...LONG_1, ...(limit === undefined ? {} : { limit }) });
        },
      }),
      rows,
    );
    expect(
      result.fills
        .filter(({ action }) => action === "close")
        .map(({ time, trigger, price, size }) => [time, trigger, price, size]),
    ).toEqual([
      [at(2), trigger, limit === undefined ? "101" : "103", "1"],
      [at(3), "take_profit", "95", "0.4"],
      [at(4), "stop", "110", "0.6"],
    ]);
  });
});

it.each(["fixed", "risk"] as const)(
  "同根反手时 adjust_exits 的旧仓止损不挂到 %s 新仓",
  (qtyType) => {
    const rows: Ohlc[] = [
      [100, 100, 100, 100],
      [100, 106, 99, 105],
      [101, 104, 99, 102],
      [102, 102, 94, 96],
    ];
    const result = run(
      onBar(rows, {
        0: ({ strategy }) => {
          strategy.entry("P", "long", LONG_1);
          strategy.exit("XL", "P", {
            stop: 90,
            take_profit_tiers: [{ limit: 120, qty_percent: 50 }],
          });
        },
        1: ({ strategy }) => {
          strategy.entry("P", "short", { qty: 1, qty_type: qtyType });
          strategy.exit("XS", "P", {
            ...(qtyType === "risk" ? { stop: 110 } : {}),
            take_profit_tiers: [{ limit: 95, qty_percent: 100 }],
          });
          strategy.adjust_exits({ stop: 101 });
        },
      }),
      rows,
    );
    expect(exitsOf(result)).toMatchObject([
      { time: at(2), orderId: "P", trigger: "market" },
      { time: at(3), orderId: "XS", trigger: "take_profit", price: "95" },
    ]);
  },
);
