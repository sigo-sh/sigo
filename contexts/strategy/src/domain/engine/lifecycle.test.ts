import { describe, expect, it } from "vitest";

import type { CompiledScript } from "../signal/dsl";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../value-objects/marketData";
import { RunConfigSchema } from "../value-objects/runConfig";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { ENGINE_CHANGELOG, ENGINE_VERSION, engineChangesSince } from "../value-objects/versions";
import { intrabarStep } from "./intrabar";
import {
  ledgerStep,
  pauseEngine,
  rewarmEngine,
  stepEngine,
  warmupEngine,
  type EngineSnapshot,
} from "./session";

// 模拟部署的生命周期（spec §5，SIGLA-1879）在引擎上的几步：暂停（不再开新仓）、暂停期间只走账本、恢复 / 换版本时重建信号
// 状态而账本不动。

const T0 = Date.UTC(2025, 0, 1);
const H1 = TIMEFRAME_MS["1h"];
const MARKET: MarketSpec = {
  coin: "TEST",
  szDecimals: 2,
  maxLeverage: 10,
  marginTiers: [{ lowerBound: "0", maxLeverage: 10 }],
};
const config = RunConfigSchema.parse({
  coin: "TEST",
  interval: "1h",
  leverage: 1,
  costs: { slippageBps: 0, hlFeeRate: "0" },
});

type Ohlc = readonly [open: number, high: number, low: number, close: number];

function bars(rows: readonly Ohlc[], from = 0): ArchiveCandle[] {
  return rows.map(([open, high, low, close], index) => ({
    time: T0 + (from + index) * H1,
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume: "1",
  }));
}

/** 逐根推进（交易），快照每根 JSON 往返。 */
function run(
  script: CompiledScript,
  candles: readonly ArchiveCandle[],
  from: EngineSnapshot | null = null,
) {
  let snapshot = from;
  for (const candle of candles) {
    const step = stepEngine({
      script,
      config,
      market: MARKET,
      snapshot,
      candle,
      funding: [],
      mode: "trade",
    });
    if (step.error !== null) throw new Error(step.error.message);
    snapshot = JSON.parse(JSON.stringify(step.snapshot)) as EngineSnapshot;
  }
  if (snapshot === null) throw new Error("no bars");
  return snapshot;
}

/** 第 2 根开多并挂止损（95）与一张远处的限价加仓单；第 3 根收盘再发一张市价入场单（反手做空）和一张市价平仓单。 */
const busy: CompiledScript = ({ strategy, state }) => {
  const n = (typeof state["n"] === "number" ? state["n"] : 0) + 1;
  state["n"] = n;
  if (n === 1) strategy.entry("L", "long");
  if (n === 2) {
    strategy.exit("SL", "L", { stop: 95 });
    strategy.entry("D", "short", { limit: 200 });
  }
  if (n === 3) {
    strategy.close("L");
    strategy.entry("S", "short");
  }
};

describe("暂停：不再开新仓，平仓类照常", () => {
  it("撤掉挂着的限价入场单与待成交的市价入场单；离场单与待成交的平仓单留着", () => {
    const snapshot = run(
      busy,
      bars([
        [100, 101, 99, 100],
        [100, 101, 99, 100],
        [100, 101, 99, 100],
      ]),
    );
    expect(snapshot.ledger.limitEntries.map((intent) => intent.id)).toEqual(["D"]);
    expect(snapshot.pending.map((intent) => `${intent.kind}:${intent.id}`)).toEqual([
      "close:L",
      "entry:S",
    ]);
    const paused = pauseEngine(snapshot);
    expect(paused.ledger.limitEntries).toEqual([]);
    expect(paused.pending.map((intent) => `${intent.kind}:${intent.id}`)).toEqual(["close:L"]);
    expect(paused.ledger.exits.map((intent) => intent.id)).toEqual(["SL"]);
    expect(paused.ledger.armed).toHaveLength(1);
    expect(paused.ledger.position).toEqual(snapshot.ledger.position);
    expect(paused.signal).toEqual(snapshot.signal);
  });
});

describe("暂停期间推进一根：只走账本（离场单、强平、资金费），脚本不求值", () => {
  it("止损照样触发成交，整点资金费照样收付；不发单、不报错", () => {
    const snapshot = pauseEngine(
      run(
        busy,
        bars([
          [100, 101, 99, 100],
          [100, 101, 99, 100],
        ]),
      ),
    );
    // 持多（第 2 根开盘开出），第 3 根整点资金费 0.01%，最低价 94 触到止损 95。
    const candle = bars([[100, 100, 94, 96]], 2)[0];
    if (candle === undefined) throw new Error("no bar");
    const funding: FundingRate[] = [{ time: candle.time + 3, rate: "0.0001" }];
    const step = ledgerStep({ config, market: MARKET, snapshot, candle, funding, mode: "trade" });
    expect(step.error).toBeNull();
    expect(step.events.trades).toMatchObject([{ exitTrigger: "stop", exitPrice: "95" }]);
    expect(step.events.trades[0]?.funding).not.toBe("0");
    expect(JSON.parse(step.snapshot.signal.state)).toEqual({ n: 2 });
  });
});

describe("恢复 / 换版本：信号状态重新预热，账本不动", () => {
  const history = bars([
    [100, 101, 99, 100],
    [100, 101, 99, 101],
    [100, 101, 99, 102],
  ]);
  const fresh: CompiledScript = ({ state, ta, close }) => {
    state["bars"] = (typeof state["bars"] === "number" ? state["bars"] : 0) + 1;
    ta.sma(close, 2);
  };

  function warmed(script: CompiledScript, candles = history) {
    const outcome = warmupEngine({ script, config, market: MARKET, candles });
    if (!outcome.ok) throw new Error(outcome.error.message);
    return outcome.snapshot;
  }

  function switchedTo(script: CompiledScript) {
    const candles = history.slice(0, 2);
    return rewarmEngine(run(busy, candles), warmed(script, candles), { clearOrders: true });
  }

  it("恢复：账户、持仓、离场单、待成交的平仓单都留着；指标、state、K 线换成预热出来的", () => {
    const paused = pauseEngine(
      run(
        busy,
        bars([
          [100, 101, 99, 100],
          [100, 101, 99, 100],
          [100, 101, 99, 100],
        ]),
      ),
    );
    const resumed = rewarmEngine(paused, warmed(fresh), { clearOrders: false });
    expect(resumed.ledger).toEqual(paused.ledger);
    expect(resumed.pending).toEqual(paused.pending);
    expect(resumed.buyAndHoldOpen).toBe(paused.buyAndHoldOpen);
    expect(JSON.parse(resumed.signal.state)).toEqual({ bars: 3 });
    expect(resumed.signal.indicators).toHaveLength(1);
  });

  it("换版本：撤掉限价与待成交市价开仓单，保留当前离场单与待成交平仓单", () => {
    const running = run(
      busy,
      bars([
        [100, 101, 99, 100],
        [100, 101, 99, 100],
        [100, 101, 99, 100],
      ]),
    );
    const switched = rewarmEngine(running, warmed(fresh), { clearOrders: true });
    expect(switched.ledger).toEqual({ ...running.ledger, limitEntries: [], exits: [] });
    expect(switched.ledger.position).not.toBeNull();
    expect(switched.pending).toEqual(running.pending.filter((intent) => intent.kind === "close"));
    expect(JSON.parse(switched.signal.state)).toEqual({ bars: 3 });
    const closed = run(fresh, bars([[100, 101, 99, 100]], 3), switched);
    expect(closed.ledger.position).toBeNull();
    expect(closed.ledger.armed).toEqual([]);
  });

  it("换版本后首次收盘没重声明，旧止损仍在下一根盘中触发", () => {
    const switched = switchedTo(fresh);
    const snapshot = run(fresh, bars([[100, 101, 99, 100]], 2), switched);
    const exited = intrabarStep({
      config,
      market: MARKET,
      snapshot,
      barTime: T0 + 3 * H1,
      minutes: bars([[100, 100, 94, 96]], 3),
      funding: [],
      missingFunding: "skip",
    });
    expect(exited.kind).toBe("exited");
    if (exited.kind !== "exited") throw new Error("stop did not trigger");
    expect(exited.trades).toMatchObject([
      { exitOrderId: "SL", exitTrigger: "stop", exitPrice: "95" },
    ]);
    expect(exited.snapshot.ledger).toMatchObject({ position: null, exits: [], armed: [] });
  });

  it("新版本同 id 替换旧止损，并恢复该 id 普通离场单的重挂语义", () => {
    const replacement: CompiledScript = ({ strategy }) => strategy.exit("SL", "L", { stop: 90 });
    const replaced = run(replacement, bars([[100, 101, 99, 100]], 2), switchedTo(replacement));
    expect(replaced.ledger.armed).toMatchObject([{ intent: { id: "SL" }, stop: "90" }]);
    expect(replaced.ledger.exits).toMatchObject([{ id: "SL", stop: 90 }]);
    const held = run(fresh, bars([[100, 100, 94, 96]], 3), replaced);
    expect(held.ledger.position).not.toBeNull();
    const closed = run(fresh, bars([[96, 97, 89, 90]], 4), held);
    expect(closed.ledger.position).toBeNull();
    const entry: CompiledScript = ({ strategy }) => strategy.entry("L", "long");
    const reopened = run(
      entry,
      bars(
        [
          [100, 101, 99, 100],
          [100, 101, 99, 100],
        ],
        5,
      ),
      closed,
    );
    expect(reopened.ledger.armed).toMatchObject([{ intent: { id: "SL" }, stop: "90" }]);
  });

  it("新版本 strategy.cancel 能取消保留的旧止损", () => {
    const cancel: CompiledScript = ({ strategy }) => strategy.cancel("SL");
    const canceled = run(cancel, bars([[100, 101, 99, 100]], 2), switchedTo(cancel));
    expect(canceled.ledger.armed).toEqual([]);
    const held = run(fresh, bars([[100, 100, 94, 96]], 3), canceled);
    expect(held.ledger.position).not.toBeNull();
  });

  it.each([
    { options: { limit: 110 }, trigger: "take_profit", price: "110" },
    { options: { trail_offset: 5 }, trigger: "trailing_stop", price: "100" },
    { options: { trail_offset: 5, trail_price: 120 }, trigger: "trailing_stop", price: "116" },
  ])("换版本保留 $trigger 的价位与追踪进度（$price）", ({ options, trigger, price }) => {
    const old: CompiledScript = ({ strategy, state }) => {
      if (state["sent"] === true) return;
      state["sent"] = true;
      strategy.entry("L", "long");
      strategy.exit("exit", "L", options);
      strategy.exit("unused", "future", { stop: 95 });
    };
    const candles = bars([
      [100, 101, 99, 100],
      [100, 105, 99, 104],
    ]);
    const running = run(old, candles);
    const switched = rewarmEngine(running, warmed(fresh, candles), { clearOrders: true });
    expect(switched.ledger.armed).toEqual(running.ledger.armed);
    expect(switched.ledger.exits).toEqual([]);
    // 尚未到启动价的追踪单先随下一根上涨启动，再用该根极值判断后续盘中触发。
    const snapshot =
      options.trail_price === undefined
        ? switched
        : run(fresh, bars([[104, 121, 104, 120]], 2), switched);
    const from = options.trail_price === undefined ? 2 : 3;
    const exited = intrabarStep({
      config,
      market: MARKET,
      snapshot,
      barTime: T0 + from * H1,
      minutes: bars([[120, 121, 99, 100]], from),
      funding: [],
      missingFunding: "skip",
    });
    expect(exited.kind).toBe("exited");
    if (exited.kind !== "exited") throw new Error("exit did not trigger");
    expect(exited.trades).toMatchObject([
      { exitOrderId: "exit", exitTrigger: trigger, exitPrice: price },
    ]);
  });

  it.each(["stop", "close", "reverse"])(
    "%s 平掉当前仓位后旧离场单作废，同 entry id 再开仓不会重生",
    (action) => {
      const switched = switchedTo(fresh);
      const close: CompiledScript = ({ strategy }) => {
        if (action === "close") strategy.close("L");
        if (action === "reverse") strategy.entry("S", "short");
      };
      const closing = run(close, bars([[100, 101, 99, 100]], 2), switched);
      const closed = run(
        fresh,
        bars([action === "stop" ? [100, 100, 94, 96] : [100, 101, 99, 100]], 3),
        closing,
      );
      expect(closed.ledger.armed).toEqual([]);
      expect(closed.ledger.exits).toEqual([]);
      const entry: CompiledScript = ({ strategy }) => strategy.entry("L", "long");
      const reopened = run(
        entry,
        bars(
          [
            [100, 101, 99, 100],
            [100, 101, 94, 96],
          ],
          4,
        ),
        closed,
      );
      expect(reopened.ledger.position?.entryId).toBe("L");
      expect(reopened.ledger.armed).toEqual([]);
    },
  );

  it.each([90, 97])("新止损 %s 与旧止损并存，先触到的那张成交", (stop) => {
    const next: CompiledScript = ({ strategy }) => strategy.exit("new", "L", { stop });
    const updated = run(next, bars([[100, 101, 99, 100]], 2), switchedTo(next));
    expect(updated.ledger.armed.map((exit) => exit.intent.id)).toEqual(["SL", "new"]);
    const candle = bars([[100, 100, 89, 90]], 3)[0];
    if (candle === undefined) throw new Error("no bar");
    const closed = ledgerStep({
      config,
      market: MARKET,
      snapshot: updated,
      candle,
      funding: [],
      mode: "trade",
    });
    expect(closed.events.trades).toMatchObject([
      { exitOrderId: stop === 90 ? "SL" : "new", exitPrice: stop === 90 ? "95" : "97" },
    ]);
  });
});

describe("引擎变更记录（部署上展示，spec §7）", () => {
  it("当前版本是记录的最后一条；某版本之后的变更按先后列出", () => {
    expect(ENGINE_CHANGELOG.at(-1)?.version).toBe(ENGINE_VERSION);
    const [first, second] = ENGINE_CHANGELOG;
    if (first === undefined || second === undefined) throw new Error("changelog too short");
    expect(engineChangesSince(first.version)[0]).toEqual(second);
    expect(engineChangesSince(ENGINE_VERSION)).toEqual([]);
    expect(engineChangesSince("unknown")).toEqual(ENGINE_CHANGELOG);
  });
});
