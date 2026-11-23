import { describe, expect, it } from "vitest";

import type { CompiledScript } from "../signal/dsl";
import type { ArchiveCandle, MarketSpec } from "../value-objects/marketData";
import { RunConfigSchema, type RunConfig } from "../value-objects/runConfig";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { exitBandOf, intrabarStep, type IntrabarInput } from "./intrabar";
import { stepEngine, type EngineSnapshot } from "./session";

// 模拟部署的盘中检查（spec §5，SIGLA-1878）：正在走的那根里，离场单与强平按每根 1m 的高低价判断，触发了就在那一分钟按触发价
// 加滑点成交；收盘那一步接着走（限价单、求值），不会再平一次。

const T0 = Date.UTC(2025, 0, 1);
const M1 = 60_000;
const H1 = TIMEFRAME_MS["1h"];
const MARKET: MarketSpec = {
  coin: "TEST",
  szDecimals: 2,
  maxLeverage: 10,
  marginTiers: [{ lowerBound: "0", maxLeverage: 10 }],
};

function configOf(overrides: Record<string, unknown> = {}): RunConfig {
  return RunConfigSchema.parse({
    coin: "TEST",
    interval: "1h",
    leverage: 1,
    costs: { slippageBps: 0, hlFeeRate: "0" },
    ...overrides,
  });
}

type Ohlc = readonly [open: number, high: number, low: number, close: number];

function candle(time: number, [open, high, low, close]: Ohlc): ArchiveCandle {
  return {
    time,
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume: "1",
  };
}

/** 从 `from` 起逐分钟的 1m。 */
function minutes(from: number, rows: readonly Ohlc[]): ArchiveCandle[] {
  return rows.map((row, index) => candle(from + index * M1, row));
}

const flat = (price: number): Ohlc => [price, price, price, price];

/** 第 1 根收盘：开多 1 个，挂止损 95、止盈 110（下一根开盘成交）。 */
const bracketed: CompiledScript = ({ strategy, state }) => {
  const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
  state["n"] = n;
  if (n === 1) {
    strategy.entry("L", "long", { qty: 1, qty_type: "fixed" });
    strategy.exit("X", "L", { stop: 95, limit: 110 });
  }
};

/** 交易完第 1 根（收盘 100）之后的快照：开多的市价单等第 2 根开盘成交。 */
function afterFirstBar(script: CompiledScript, config: RunConfig): EngineSnapshot {
  const step = stepEngine({
    script,
    config,
    market: MARKET,
    snapshot: null,
    candle: candle(T0, flat(100)),
    funding: [],
    mode: "trade",
  });
  return JSON.parse(JSON.stringify(step.snapshot)) as EngineSnapshot;
}

/** 某几个整点的费率（同一个值）。 */
function rates(hours: readonly number[], rate: string) {
  return hours.map((time) => ({ time, rate }));
}

/** 缺省：第 2 根（1h）开盘那个整点费率 0（归档已收录）。 */
function intrabar(overrides: Partial<IntrabarInput> & Pick<IntrabarInput, "minutes">) {
  const config = overrides.config ?? configOf();
  return intrabarStep({
    config,
    market: MARKET,
    snapshot: overrides.snapshot ?? afterFirstBar(bracketed, config),
    barTime: T0 + H1,
    funding: rates([T0 + H1], "0"),
    missingFunding: "wait",
    ...overrides,
  });
}

describe("盘中触发：在那一分钟按触发价加滑点成交", () => {
  it("开盘市价单按第一分钟的开盘价成交；第 3 分钟碰到止损，按止损价加滑点在那一分钟平仓", () => {
    const config = configOf({ costs: { slippageBps: 10, hlFeeRate: "0" } });
    const outcome = intrabar({
      config,
      minutes: minutes(T0 + H1, [flat(100), [100, 101, 99, 100], [100, 100, 94, 96]]),
    });

    expect(outcome.kind).toBe("exited");
    if (outcome.kind !== "exited") return;
    expect(outcome.time).toBe(T0 + H1 + 2 * M1);
    expect(
      outcome.fills.map(({ time, action, price, trigger }) => [time, action, price, trigger]),
    ).toEqual([
      [T0 + H1, "open", "100.1", "market"],
      [T0 + H1 + 2 * M1, "close", "94.905", "stop"],
    ]);
    expect(outcome.trades).toHaveLength(1);
    expect(outcome.trades[0]?.exitTime).toBe(T0 + H1 + 2 * M1);
    expect(outcome.snapshot.ledger.position).toBeNull();
    expect(outcome.snapshot.pending).toEqual([]);
  });

  it("收盘那一步从盘中成交后的快照接着走：照常求值，不再平一次", () => {
    const outcome = intrabar({ minutes: minutes(T0 + H1, [flat(100), [100, 100, 94, 96]]) });
    if (outcome.kind !== "exited") throw new Error(outcome.kind);
    const closed = stepEngine({
      script: bracketed,
      config: configOf(),
      market: MARKET,
      snapshot: outcome.snapshot,
      candle: candle(T0 + H1, [100, 101, 94, 97]),
      funding: rates([T0 + H1], "0"),
      mode: "trade",
    });

    expect(closed.events.fills).toEqual([]);
    expect(closed.events.trades).toEqual([]);
    expect(JSON.parse(closed.snapshot.signal.state)).toEqual({ n: 2 });
    expect(closed.snapshot.ledger.cash).toBe(outcome.snapshot.ledger.cash);
  });

  it("同一分钟里止损和止盈都碰到：先止损", () => {
    const outcome = intrabar({ minutes: minutes(T0 + H1, [flat(100), [100, 111, 94, 100]]) });
    if (outcome.kind !== "exited") throw new Error(outcome.kind);
    expect(outcome.fills.at(-1)).toMatchObject({ price: "95", trigger: "stop" });
  });

  it("止盈先被碰到（之后同一根里才碰到止损）：按止盈成交——整根回测只看高低价，会按先止损", () => {
    const rows: Ohlc[] = [flat(100), [100, 111, 100, 109], [109, 109, 94, 95]];
    const outcome = intrabar({ minutes: minutes(T0 + H1, rows) });
    if (outcome.kind !== "exited") throw new Error(outcome.kind);
    expect(outcome.time).toBe(T0 + H1 + M1);
    expect(outcome.fills.at(-1)).toMatchObject({ price: "110", trigger: "take_profit" });

    const wholeBar = stepEngine({
      script: bracketed,
      config: configOf(),
      market: MARKET,
      snapshot: afterFirstBar(bracketed, configOf()),
      candle: candle(T0 + H1, [100, 111, 94, 95]),
      funding: rates([T0 + H1], "0"),
      mode: "trade",
    });
    expect(wholeBar.events.fills.at(-1)).toMatchObject({ price: "95", trigger: "stop" });
  });

  it("这一分钟开盘就越过止损价（跳空）：按这一分钟的开盘价成交", () => {
    const outcome = intrabar({ minutes: minutes(T0 + H1, [flat(100), [93, 94, 92, 93]]) });
    if (outcome.kind !== "exited") throw new Error(outcome.kind);
    expect(outcome.fills.at(-1)).toMatchObject({ price: "93", trigger: "stop" });
  });

  it("追踪止损在盘中不推进：价位用开盘前的极值，本根的新高下一根才生效", () => {
    const trailing: CompiledScript = ({ strategy, state }) => {
      const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
      state["n"] = n;
      if (n === 1) {
        strategy.entry("L", "long", { qty: 1, qty_type: "fixed" });
        strategy.exit("T", "L", { trail_offset: 5 });
      }
    };
    const config = configOf();
    // 开仓 100 → 追踪止损 95。盘中先涨到 120（要是盘中推进，止损会到 115），再回落到 96：不触发。
    const outcome = intrabar({
      config,
      snapshot: afterFirstBar(trailing, config),
      minutes: minutes(T0 + H1, [flat(100), [100, 120, 100, 119], [119, 119, 96, 97]]),
    });
    expect(outcome).toEqual({ kind: "none", band: { below: "95", above: null } });
  });

  it("盘中碰到强平价：在那一分钟按强平价强平", () => {
    // 10 倍杠杆开多 10 个（名义 1000，现金 100）：强平价在 95 之上，先于止损。
    const config = configOf({ leverage: 10, initialCapital: "100" });
    const levered: CompiledScript = ({ strategy, state }) => {
      const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
      state["n"] = n;
      if (n === 1) {
        strategy.entry("L", "long", { qty: 10, qty_type: "fixed" });
        strategy.exit("X", "L", { stop: 90 });
      }
    };
    const outcome = intrabar({
      config,
      snapshot: afterFirstBar(levered, config),
      minutes: minutes(T0 + H1, [flat(100), [100, 100, 99, 99], [99, 99, 89, 90]]),
    });
    if (outcome.kind !== "exited") throw new Error(outcome.kind);
    expect(outcome.time).toBe(T0 + H1 + 2 * M1);
    expect(outcome.fills.at(-1)).toMatchObject({ trigger: "liquidation" });
    expect(outcome.trades[0]?.exitOrderId).toBe("liquidation");
  });

  it.each(["close", "reverse", "entry"] as const)(
    "1m 开盘跳空：旧仓先强平，再处理 %s，收盘不重复成交",
    (action) => {
      const config = configOf({ leverage: 5 });
      const script: CompiledScript = ({ strategy, state }) => {
        const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
        state["n"] = n;
        if (n === 1) strategy.entry("L", "long");
        if (n === 2) {
          if (action === "close") strategy.close("L");
          else strategy.entry("next", action === "reverse" ? "short" : "long");
        }
      };
      const held = stepEngine({
        script,
        config,
        market: MARKET,
        snapshot: afterFirstBar(script, config),
        candle: candle(T0 + H1, flat(100)),
        funding: [],
        mode: "trade",
      });
      const barTime = T0 + 2 * H1;
      const outcome = intrabar({
        config,
        snapshot: held.snapshot,
        barTime,
        minutes: minutes(barTime, [flat(50)]),
        funding: action === "close" ? [] : rates([barTime], "0.001"),
      });
      if (action === "close") {
        if (outcome.kind !== "exited") throw new Error(outcome.kind);
        expect(outcome.time).toBe(barTime);
        expect(outcome.trades).toMatchObject([
          { exitTrigger: "liquidation", exitPrice: "50", netPnl: "-2000" },
        ]);
        expect(outcome.snapshot.ledger.cash).toBe("8000");
        expect(outcome.snapshot.pending).toEqual([]);
        expect(outcome.snapshot.ledger.position).toBeNull();
        const closed = stepEngine({
          script,
          config,
          market: MARKET,
          snapshot: outcome.snapshot,
          candle: candle(barTime, flat(50)),
          funding: rates([barTime], "0.001"),
          mode: "trade",
        });
        expect(closed.events.fills).toEqual([]);
        expect(closed.events.trades).toEqual([]);
        expect(closed.snapshot.ledger.cash).toBe("8000");
        return;
      }
      // 新仓还在：只回报新区间，不提前落盘；否则收盘会对新仓重复结整点资金费。
      expect(outcome.kind).toBe("none");
      if (outcome.kind !== "none") throw new Error(outcome.kind);
      expect(outcome.band).not.toBeNull();
      const closed = stepEngine({
        script,
        config,
        market: MARKET,
        snapshot: held.snapshot,
        candle: candle(barTime, flat(50)),
        funding: rates([barTime], "0.001"),
        mode: "trade",
      });
      expect(closed.events.fills.map((fill) => fill.trigger)).toEqual(["liquidation", "market"]);
      expect(closed.events.trades).toMatchObject([{ netPnl: "-2000" }]);
      expect(closed.snapshot.ledger.cash).toBe(action === "reverse" ? "8004" : "7988");
      expect(closed.snapshot.ledger.position).toMatchObject({
        entryId: "next",
        size: "160",
        funding: action === "reverse" ? "8" : "-8",
      });
      // 另一条路径：新仓在后面一分钟再被强平，旧强平与新仓的记录一起落盘，收盘也不再结资金费。
      const later = intrabar({
        config,
        snapshot: held.snapshot,
        barTime,
        minutes: minutes(barTime, [flat(50), flat(action === "reverse" ? 60 : 40)]),
        funding: rates([barTime], "0.001"),
      });
      if (later.kind !== "exited") throw new Error(later.kind);
      expect(later.time).toBe(barTime + M1);
      expect(later.trades).toMatchObject([
        { exitTrigger: "liquidation", netPnl: "-2000" },
        { exitTrigger: "liquidation", netPnl: "-1600", funding: action === "reverse" ? "8" : "-8" },
      ]);
      expect(later.snapshot.ledger.cash).toBe("6400");
      expect(later.snapshot.ledger.position).toBeNull();
      expect(later.snapshot.pending).toEqual([]);
      const afterExit = stepEngine({
        script,
        config,
        market: MARKET,
        snapshot: later.snapshot,
        candle: candle(barTime, [50, 60, 40, 50]),
        funding: rates([barTime], "0.001"),
        mode: "trade",
      });
      expect(afterExit.events.fills).toEqual([]);
      expect(afterExit.events.trades).toEqual([]);
      expect(afterExit.snapshot.ledger.cash).toBe("6400");
    },
  );

  it("这根之外的分钟不看；没有分钟 → 没触发", () => {
    const early = minutes(T0, [[100, 100, 1, 1]]);
    const late = minutes(T0 + 2 * H1, [[100, 100, 1, 1]]);
    expect(intrabar({ minutes: [...early, ...late] })).toEqual({ kind: "none", band: null });
  });
});

describe("盘中平掉的仓位只结实际持有过的整点资金费", () => {
  const H4 = TIMEFRAME_MS["4h"];
  const config = configOf({ interval: "4h" });
  const bar = T0 + H4;
  const hours = [bar, bar + H1, bar + 2 * H1, bar + 3 * H1];
  // 开盘 100、第 1 个整点 102、1:30 碰到止损 95。
  const rows = [
    candle(bar, flat(100)),
    candle(bar + H1, flat(102)),
    candle(bar + H1 + 30 * M1, [101, 101, 94, 96]),
  ];
  const base = { config, barTime: bar, snapshot: afterFirstBar(bracketed, config), minutes: rows };

  it("开盘那个整点按开盘价、之后到点的整点按那一分钟的开盘价结；平仓之后的整点不结（整根回测会在开盘时按整根提前扣）", () => {
    const outcome = intrabar({ ...base, funding: rates(hours, "0.001") });
    if (outcome.kind !== "exited") throw new Error(outcome.kind);
    // 多头付：1 × 100 × 0.001 + 1 × 102 × 0.001。
    expect(outcome.trades[0]?.funding).toBe("-0.202");
  });

  it("触发之前有个整点的资金费归档还没收录：wait 先不成交，skip 不收付那个整点", () => {
    expect(intrabar({ ...base, funding: rates([bar], "0.001") })).toEqual({
      kind: "funding_pending",
      hour: bar + H1,
    });
    const skipped = intrabar({ ...base, funding: rates([bar], "0.001"), missingFunding: "skip" });
    if (skipped.kind !== "exited") throw new Error(skipped.kind);
    expect(skipped.trades[0]?.funding).toBe("-0.1");
  });

  it("缺的是触发之后的整点：不影响，照常成交", () => {
    const outcome = intrabar({ ...base, funding: rates(hours.slice(0, 2), "0.001") });
    expect(outcome.kind).toBe("exited");
  });
});

describe("触发区间：采集 DO 按它比对 1m，只唤醒可能触发的部署", () => {
  it("没触发：给出开盘之后的区间——多头跌到止损 / 强平价里较高的、涨到止盈", () => {
    const outcome = intrabar({ minutes: minutes(T0 + H1, [flat(100), [100, 105, 97, 104]]) });
    expect(outcome).toEqual({ kind: "none", band: { below: "95", above: "110" } });
  });

  it("强平价高于止损时，下沿是强平价", () => {
    const config = configOf({ leverage: 10, initialCapital: "100" });
    const levered: CompiledScript = ({ strategy, state }) => {
      const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
      state["n"] = n;
      if (n === 1) {
        strategy.entry("L", "long", { qty: 10, qty_type: "fixed" });
        strategy.exit("X", "L", { stop: 90 });
      }
    };
    const outcome = intrabar({
      config,
      snapshot: afterFirstBar(levered, config),
      minutes: minutes(T0 + H1, [flat(100)]),
    });
    // 开仓扣 builder fee 0.5，现金 99.5；维持保证金 5%：强平价 = 100 − (99.5 − 50) / 10 / 0.95。
    expect(outcome).toEqual({
      kind: "none",
      band: { below: "94.78947368421052631579", above: null },
    });
  });

  it("从快照算（报给采集 DO 时）：有待开盘成交的市价单 → 要看开盘价；没有仓位 → 不盯；有仓位 → 区间", () => {
    const config = configOf();
    const pending = afterFirstBar(bracketed, config);
    expect(exitBandOf(pending, config, MARKET)).toBe("open_pending");

    const held = stepEngine({
      script: bracketed,
      config,
      market: MARKET,
      snapshot: pending,
      candle: candle(T0 + H1, [100, 105, 97, 104]),
      funding: rates([T0 + H1], "0"),
      mode: "trade",
    }).snapshot;
    expect(exitBandOf(held, config, MARKET)).toEqual({ below: "95", above: "110" });

    const flatAccount = stepEngine({
      script: () => undefined,
      config,
      market: MARKET,
      snapshot: null,
      candle: candle(T0, flat(100)),
      funding: [],
      mode: "trade",
    }).snapshot;
    expect(exitBandOf(flatAccount, config, MARKET)).toBeNull();
  });
});

it("盘中部分止盈只落一次，收盘只撮合尚未处理的分钟", () => {
  const script: CompiledScript = ({ strategy }) => {
    if (strategy.position_size !== 0) return;
    strategy.entry("L", "long", { qty: 1.01, qty_type: "fixed" });
    strategy.exit("tiers", "L", {
      stop: 95,
      take_profit_tiers: [
        { limit: 110, qty_percent: 30 },
        { limit: 120, qty_percent: 70 },
      ],
    });
  };
  const from = T0 + H1;
  const partial = intrabar({
    snapshot: afterFirstBar(script, configOf()),
    minutes: minutes(from, [flat(100), [100, 112, 100, 111]]),
  });
  if (partial.kind !== "exited") throw new Error(partial.kind);
  expect(partial.snapshot.ledger.position?.size).toBe("0.71");
  expect(partial.fills.at(-1)).toMatchObject({
    time: from + M1,
    size: "0.3",
    trigger: "take_profit",
  });
  const resumed = intrabar({
    snapshot: partial.snapshot,
    minutes: minutes(from, [flat(100), [100, 112, 100, 111]]),
  });
  expect(resumed).toEqual({ kind: "none", band: { below: "95", above: "120" } });
  const closed = stepEngine({
    script,
    config: configOf(),
    market: MARKET,
    snapshot: partial.snapshot,
    candle: candle(from, [100, 122, 94, 95]),
    intrabarMinutes: minutes(from, [
      flat(100),
      [100, 112, 100, 111],
      [111, 122, 111, 121],
      [121, 121, 94, 95],
    ]),
    funding: rates([from], "0"),
    mode: "trade",
  });
  expect(closed.events.fills).toEqual([
    expect.objectContaining({ time: from + 2 * M1, size: "0.71", trigger: "take_profit" }),
  ]);
  expect(closed.snapshot.ledger.position).toBeNull();
});

it("恢复模拟快照后，同 ID 反手的新止损仍按反向仓位生效", () => {
  const script: CompiledScript = ({ strategy, close }) => {
    if (close.at(0) === 100) {
      strategy.entry("pos", "long", { qty: 1, qty_type: "fixed" });
      strategy.exit("X", "pos", { stop: 85, take_profit_tiers: [{ limit: 140, qty_percent: 50 }] });
    } else if (close.at(0) === 101) {
      strategy.entry("pos", "short", { qty: 1, qty_type: "fixed" });
      strategy.exit("X", "pos", { stop: 110, take_profit_tiers: [{ limit: 95, qty_percent: 40 }] });
    }
  };
  const config = configOf();
  const next = T0 + 2 * H1;
  const reversal = stepEngine({
    script,
    config,
    market: MARKET,
    snapshot: afterFirstBar(script, config),
    candle: candle(T0 + H1, [100, 102, 99, 101]),
    mode: "trade",
    funding: rates([T0 + H1], "0"),
  });
  const outcome = intrabar({
    config,
    snapshot: JSON.parse(JSON.stringify(reversal.snapshot)) as EngineSnapshot,
    barTime: next,
    funding: rates([next], "0"),
    minutes: minutes(next, [flat(101), [101, 130, 99, 120]]),
  });
  if (outcome.kind !== "exited") throw new Error(outcome.kind);
  expect(outcome.fills.at(-1)).toMatchObject({
    time: next + M1,
    trigger: "stop",
    price: "110",
    side: "buy",
  });
});
