import { describe, expect, it } from "vitest";

import type { Condition } from "../../value-objects/routine/condition";
import {
  CONDITION_HYSTERESIS,
  evaluate,
  runtimeStateOf,
  type CheckReading,
  type ConditionRuntimeState,
  type MinuteCandle,
  type PositionReading,
} from "./conditionEvaluator";

// 五种条件 × 待命状态机：成立命中 → 持续成立不再命中 → 退回越过回差重新待命 → 再成立再命中；基线拍只定基线。

const T0 = Date.parse("2026-10-24T08:00:00.000Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const ARMED: ConditionRuntimeState = { armed: true, baselinePending: false, snapshot: null };

function candle(openTime: number, high: string, low: string, close: string): MinuteCandle {
  return { openTime, high, low, close };
}

function priceReading(at: number, candles: MinuteCandle[]): CheckReading {
  return { checkedAt: iso(at), intervalMin: 5, candles: new Map([["BTC", candles]]) };
}

function accountReading(
  at: number,
  positions: Record<string, PositionReading>,
  marginRatio: string | null = null,
  hourlyRates: Record<string, string> = {},
): CheckReading {
  return {
    checkedAt: iso(at),
    intervalMin: 5,
    account: {
      dataTime: iso(at - 1000),
      positions: new Map(Object.entries(positions)),
      marginRatio,
    },
    funding: { dataTime: iso(at - 2000), hourlyRates: new Map(Object.entries(hourlyRates)) },
  };
}

/** 依次喂读数，返回每拍是否命中。 */
function run(condition: Condition, readings: CheckReading[], start = ARMED): boolean[] {
  let state = start;
  return readings.map((reading) => {
    const result = evaluate(condition, state, reading);
    state = result.nextState;
    return result.hit;
  });
}

describe("price_cross", () => {
  const above: Condition = {
    kind: "price_cross",
    v: 1,
    coin: "BTC",
    direction: "above",
    price: "60000",
  };

  it("插针后回落仍命中：窗口 high 穿过即成立，observed = 窗口最高、dataTime = 末根", () => {
    const at = T0 + 5 * MIN;
    const result = evaluate(
      above,
      { ...ARMED, snapshot: { v: 1, checkedAt: iso(T0) } },
      priceReading(at, [
        candle(T0 + MIN, "59800", "59500", "59700"),
        candle(T0 + 2 * MIN, "60150.5", "59600", "59650"),
        candle(T0 + 4 * MIN, "59700", "59400", "59500"),
      ]),
    );
    expect(result).toMatchObject({
      hit: true,
      coin: "BTC",
      observed: "60150.5",
      threshold: "60000",
      dataTime: iso(T0 + 4 * MIN),
      nextState: { armed: false, baselinePending: false, snapshot: { v: 1, checkedAt: iso(at) } },
    });
  });

  it("窗口只看上次检查以来：上次检查前收盘的 K 线不算", () => {
    const result = evaluate(
      above,
      { ...ARMED, snapshot: { v: 1, checkedAt: iso(T0) } },
      priceReading(T0 + 5 * MIN, [
        candle(T0 - 2 * MIN, "61000", "59000", "59500"),
        candle(T0 + MIN, "59800", "59500", "59700"),
      ]),
    );
    expect(result.hit).toBe(false);
  });

  it("持续成立只命中一次；收盘退到回差带下（60000 × 0.99 = 59400）才重新待命，再冲上去再命中", () => {
    const at = (n: number) => T0 + n * 5 * MIN;
    const tick = (n: number, high: string, close: string) =>
      priceReading(at(n), [candle(at(n) - MIN, high, close, close)]);
    expect(CONDITION_HYSTERESIS.price_cross).toBe("0.01");
    expect(
      run(above, [
        tick(1, "60100", "60050"), // 命中
        tick(2, "60300", "60200"), // 持续成立
        tick(3, "59600", "59500"), // 退回但没越过回差
        tick(4, "60100", "60050"), // 仍未重新待命
        tick(5, "59500", "59399"), // 越过回差 → 重新待命（本拍不命中）
        tick(6, "60001", "60001"), // 再命中
      ]),
    ).toEqual([true, false, false, false, false, true]);
  });

  it("重新待命那一拍之前的插针不被下一拍再判（窗口跨过上次检查所在那根 K 线）", () => {
    // 已命中（退出待命）；T1 那根 K 线里先插到 60200、又跌回 59300（收盘越过回差）→ T1 重新待命
    const t1 = T0 + 5 * MIN + 30_000;
    const spike = candle(T0 + 5 * MIN, "60200", "59300", "59300");
    const first = evaluate(
      above,
      { armed: false, baselinePending: false, snapshot: { v: 1, checkedAt: iso(T0) } },
      priceReading(t1, [spike]),
    );
    expect(first.nextState.armed).toBe(true);
    // T2：HL 回的窗口仍含那根（开盘早于 T1），但那根的插针已经报过，不再命中
    const second = evaluate(
      above,
      first.nextState,
      priceReading(T0 + 10 * MIN + 30_000, [
        spike,
        candle(T0 + 7 * MIN, "59500", "59200", "59300"),
      ]),
    );
    expect(second.hit).toBe(false);
  });

  it("below：窗口 low 穿过即成立", () => {
    const below: Condition = { ...above, direction: "below" } as Condition;
    const result = evaluate(
      below,
      ARMED,
      priceReading(T0, [candle(T0 - MIN, "60500", "59999.9", "60300")]),
    );
    expect(result).toMatchObject({ hit: true, observed: "59999.9" });
  });

  it("没有 K 线：不命中、窗口起点不前移", () => {
    const snapshot = { v: 1 as const, checkedAt: iso(T0) };
    const result = evaluate(above, { ...ARMED, snapshot }, priceReading(T0 + 5 * MIN, []));
    expect(result.hit).toBe(false);
    expect(result.nextState.snapshot).toEqual(snapshot);
  });

  it("窗口最多回看 2 个间隔：退避 / 故障后不翻出过期的穿越", () => {
    const result = evaluate(
      above,
      { ...ARMED, snapshot: { v: 1, checkedAt: iso(T0) } },
      priceReading(T0 + 60 * MIN, [
        candle(T0 + 5 * MIN, "65000", "59000", "59000"),
        candle(T0 + 59 * MIN, "59100", "59000", "59050"),
      ]),
    );
    expect(result.hit).toBe(false);
  });
});

describe("liquidation_distance", () => {
  const held: Condition = {
    kind: "liquidation_distance",
    v: 1,
    target: { scope: "held" },
    thresholdPct: "10",
  };
  const pos = (distance: string | null, szi = "1"): PositionReading => ({
    szi,
    liquidationDistance: distance,
  });

  it("held 解析为当前持仓币：取最近的那个仓位，observed 为百分数", () => {
    const result = evaluate(
      held,
      ARMED,
      accountReading(T0, { BTC: pos("0.25"), ETH: pos("0.0999"), SOL: pos(null) }),
    );
    expect(result).toMatchObject({ hit: true, coin: "ETH", observed: "9.9900", threshold: "10" });
    expect(result.dataTime).toBe(iso(T0 - 1000));
  });

  it("liquidationPx null 不成立（强平距离判不了）", () => {
    expect(evaluate(held, ARMED, accountReading(T0, { ETH: pos(null) })).hit).toBe(false);
  });

  it("持续成立只命中一次；距离回到 11%（10% × 1.1）以上才重新待命", () => {
    const at = (n: number, distance: string) =>
      accountReading(T0 + n * 5 * MIN, { BTC: pos(distance) });
    expect(
      run(held, [
        at(1, "0.1"),
        at(2, "0.05"),
        at(3, "0.109"),
        at(4, "0.09"),
        at(5, "0.1101"),
        at(6, "0.08"),
      ]),
    ).toEqual([true, false, false, false, false, true]);
  });

  it("指定币：只看该币仓位", () => {
    const btc: Condition = { ...held, target: { scope: "coin", coin: "BTC" } } as Condition;
    expect(
      evaluate(btc, ARMED, accountReading(T0, { BTC: pos("0.5"), ETH: pos("0.01") })).hit,
    ).toBe(false);
  });
});

describe("margin_ratio", () => {
  const condition: Condition = { kind: "margin_ratio", v: 1, threshold: "0.8" };
  const at = (n: number, ratio: string | null) => accountReading(T0 + n * 5 * MIN, {}, ratio);

  it("≥ 阈值即成立；observed 为比值 4 位", () => {
    expect(evaluate(condition, ARMED, at(0, "0.81234"))).toMatchObject({
      hit: true,
      coin: null,
      observed: "0.8123",
      threshold: "0.8",
    });
  });

  it("持续成立只命中一次；退到 0.72（0.8 × 0.9）以下才重新待命", () => {
    expect(
      run(condition, [
        at(1, "0.8"),
        at(2, "0.95"),
        at(3, "0.75"),
        at(4, "0.85"),
        at(5, "0.7199"),
        at(6, "0.8"),
      ]),
    ).toEqual([true, false, false, false, false, true]);
  });

  it("算不出保证金率：不成立", () => {
    expect(evaluate(condition, ARMED, at(0, null)).hit).toBe(false);
  });
});

describe("funding_rate", () => {
  const adverse: Condition = {
    kind: "funding_rate",
    v: 1,
    target: { scope: "held" },
    side: "adverse",
    hourlyRatePct: "0.01",
  };
  const long: PositionReading = { szi: "0.5", liquidationDistance: null };
  const short: PositionReading = { szi: "-2", liquidationDistance: null };

  it("held + 不利方向：多头遇正费率、空头遇负费率；取最不利的币", () => {
    const result = evaluate(
      adverse,
      ARMED,
      accountReading(T0, { BTC: long, ETH: short }, null, {
        BTC: "0.00012",
        ETH: "-0.0002",
        SOL: "0.01",
      }),
    );
    expect(result).toMatchObject({ hit: true, coin: "ETH", observed: "0.0200", threshold: "0.01" });
    expect(result.dataTime).toBe(iso(T0 - 2000));
  });

  it("对持仓有利的费率不成立；没仓位不判", () => {
    expect(
      evaluate(adverse, ARMED, accountReading(T0, { BTC: long }, null, { BTC: "-0.001" })).hit,
    ).toBe(false);
    expect(evaluate(adverse, ARMED, accountReading(T0, {}, null, { BTC: "0.001" })).hit).toBe(
      false,
    );
  });

  it("持续成立只命中一次；退到 0.009%/h（× 0.9）以下才重新待命", () => {
    const at = (n: number, rate: string) =>
      accountReading(T0 + n * 5 * MIN, { BTC: long }, null, { BTC: rate });
    expect(
      run(adverse, [
        at(1, "0.0001"),
        at(2, "0.0003"),
        at(3, "0.000095"),
        at(4, "0.0002"),
        at(5, "0.00008"),
        at(6, "0.00011"),
      ]),
    ).toEqual([true, false, false, false, false, true]);
  });

  it("指定币 + 任一方向：取绝对值", () => {
    const either: Condition = {
      ...adverse,
      target: { scope: "coin", coin: "BTC" },
      side: "either",
    } as Condition;
    expect(evaluate(either, ARMED, accountReading(T0, {}, null, { BTC: "-0.0005" }))).toMatchObject(
      {
        hit: true,
        observed: "0.0500",
      },
    );
  });
});

describe("position_change", () => {
  const all: Condition = { kind: "position_change", v: 1, target: { scope: "all" } };
  const p = (szi: string): PositionReading => ({ szi, liquidationDistance: null });
  const at = (n: number, positions: Record<string, PositionReading>) =>
    accountReading(T0 + n * 5 * MIN, positions);

  it("首拍只记快照；开仓 / 不变 / 反手 / 平仓：变化即命中、不变不命中（快照每拍更新，无需回差）", () => {
    expect(
      run(
        all,
        [
          at(0, {}),
          at(1, { BTC: p("0.1") }),
          at(2, { BTC: p("0.1") }),
          at(3, { BTC: p("-0.1") }),
          at(4, {}),
        ],
        { armed: true, baselinePending: true, snapshot: null },
      ),
    ).toEqual([false, true, false, true, true]);
  });

  it("observed = 现在的 szi、threshold = 上次的 szi", () => {
    const start = evaluate(
      all,
      { ...ARMED, baselinePending: true },
      at(0, { ETH: p("2") }),
    ).nextState;
    expect(evaluate(all, start, at(1, {}))).toMatchObject({
      hit: true,
      coin: "ETH",
      observed: "0",
      threshold: "2",
    });
  });

  it("同向增减：不给 sizeChangePct 不算；给了超过才算", () => {
    const resize: Condition = { ...all, sizeChangePct: "50" } as Condition;
    const start = evaluate(
      all,
      { ...ARMED, baselinePending: true },
      at(0, { BTC: p("1") }),
    ).nextState;
    expect(evaluate(all, start, at(1, { BTC: p("1.4") })).hit).toBe(false);
    expect(evaluate(resize, start, at(1, { BTC: p("1.4") })).hit).toBe(false);
    expect(evaluate(resize, start, at(1, { BTC: p("1.5") })).hit).toBe(true);
  });
});

describe("基线（baseline_pending）", () => {
  it("首检只定基线：已成立也不命中、仍待命；下一拍才按成立命中", () => {
    const condition: Condition = { kind: "margin_ratio", v: 1, threshold: "0.8" };
    const reading = accountReading(T0, {}, "0.9");
    const first = evaluate(condition, runtimeStateOf(null), reading);
    expect(first).toMatchObject({ hit: false, nextState: { armed: true, baselinePending: false } });
    expect(evaluate(condition, first.nextState, accountReading(T0 + 5 * MIN, {}, "0.9")).hit).toBe(
      true,
    );
  });

  it("价格基线拍记下窗口起点：之前的插针不报，之后的穿越照报", () => {
    const condition: Condition = {
      kind: "price_cross",
      v: 1,
      coin: "BTC",
      direction: "above",
      price: "60000",
    };
    const first = evaluate(
      condition,
      runtimeStateOf(null),
      priceReading(T0, [candle(T0 - MIN, "61000", "59000", "59500")]),
    );
    expect(first.hit).toBe(false);
    expect(first.nextState.snapshot).toEqual({ v: 1, checkedAt: iso(T0) });
    const second = evaluate(
      condition,
      first.nextState,
      priceReading(T0 + 5 * MIN, [candle(T0 + 2 * MIN, "60010", "59900", "59950")]),
    );
    expect(second.hit).toBe(true);
  });
});

describe("runtimeStateOf", () => {
  it("快照形状不对（旧版 / 脏数据）当没有快照", () => {
    expect(
      runtimeStateOf({
        routineId: "r",
        idx: 0,
        armed: false,
        baselinePending: false,
        snapshot: { v: 9, foo: 1 },
        updatedAt: iso(T0),
      }),
    ).toEqual({ armed: false, baselinePending: false, snapshot: null });
  });
});
