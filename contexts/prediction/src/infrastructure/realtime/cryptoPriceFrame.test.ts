import { describe, expect, it } from "vitest";

import { decodeCryptoPriceMessage } from "./cryptoPriceFrame";

/**
 * 报文取自 2026-07-21 对 `wss://ws-live-data.polymarket.com` 的实测抓帧
 * （探针 `.scratch/prediction-updown-chart/ws/`）——**逐字节照录，别按直觉改**。
 */

/** 增量帧：注意 `topic` 是订阅时用的 `crypto_prices_chainlink`。 */
const UPDATE_FRAME = {
  connection_id: "gUugYO5igWeIKEh8BA==",
  payload: {
    full_accuracy_value: "65519049110000000000000",
    symbol: "btc/usd",
    timestamp: 1784612379000,
    value: 65519.04911,
  },
  timestamp: 1784612380004,
  topic: "crypto_prices_chainlink",
  type: "update",
};

/** 🔴 回填帧：`topic` 实测是 `crypto_prices`，**不是**订阅用的 `crypto_prices_chainlink`。 */
const BACKFILL_FRAME = {
  payload: {
    data: [
      { timestamp: 1784612319000, value: 65514.95046 },
      { timestamp: 1784612320000, value: 65514.9461 },
      { timestamp: 1784612377000, value: 65519.182195 },
    ],
    symbol: "btc/usd",
  },
  topic: "crypto_prices",
  type: "subscribe",
};

describe("decodeCryptoPriceMessage — 增量帧", () => {
  it("解出单点，携全精度定点串与有损浮点两者", () => {
    const frame = decodeCryptoPriceMessage(UPDATE_FRAME);
    expect(frame).toEqual({
      kind: "update",
      symbol: "btc/usd",
      points: [
        {
          timestampMs: 1784612379000,
          fullAccuracyValue: "65519049110000000000000",
          value: "65519.04911",
        },
      ],
    });
  });

  it("🔴 定点串携带的精度**严格多于**浮点字段——锁死「取 full_accuracy_value 不取 value」（D10）", () => {
    const frame = decodeCryptoPriceMessage(UPDATE_FRAME);
    const point = frame!.points[0]!;

    // 定点串 ÷ 1e18 的真值 vs 浮点字段：**两者不等**。
    // 若哪天有人把解码改成只取 `value`，这条会红——这正是它存在的理由。
    expect(point.fullAccuracyValue).not.toBeNull();
    const fromFixed = BigInt(point.fullAccuracyValue!);
    const fromFloat = BigInt(Math.round(Number(point.value) * 1e18));
    expect(fromFixed).not.toBe(fromFloat);

    // 具体差在哪：浮点已丢尾数（e18 标度下差了三位数量级以上的整数尾）。
    expect(fromFixed.toString()).toBe("65519049110000000000000");
    expect(fromFloat.toString()).not.toBe("65519049110000000000000");
  });
});

describe("decodeCryptoPriceMessage — 回填帧", () => {
  it("🔴 `topic` 是 crypto_prices 而非订阅用的 chainlink topic —— 照样解出全部点", () => {
    // 这条锁死 ADR-0065 A-9.4 陷阱 1：按 topic 过滤会把整个回填丢掉，
    // 而回填是「打开就有图」的唯一来源，失败模式是静默的（图干等 60 秒）。
    expect(BACKFILL_FRAME.topic).not.toBe("crypto_prices_chainlink");

    const frame = decodeCryptoPriceMessage(BACKFILL_FRAME);
    expect(frame?.kind).toBe("backfill");
    expect(frame?.symbol).toBe("btc/usd");
    expect(frame?.points).toHaveLength(3);
  });

  it("🔴 回填点没有 full_accuracy_value，只有有损浮点（已知的精度分层，非漏解）", () => {
    const frame = decodeCryptoPriceMessage(BACKFILL_FRAME);
    expect(frame!.points.every((p) => p.fullAccuracyValue === null)).toBe(true);
    expect(frame!.points[0]).toEqual({
      timestampMs: 1784612319000,
      fullAccuracyValue: null,
      value: "65514.95046",
    });
  });

  it("空 data 是合法的「该 symbol 无历史」，不是解码失败", () => {
    const frame = decodeCryptoPriceMessage({
      payload: { data: [], symbol: "btc/usd" },
      type: "subscribe",
    });
    expect(frame).toEqual({ kind: "backfill", symbol: "btc/usd", points: [] });
  });

  it("残缺的点被逐点丢弃，不牵连整帧", () => {
    const frame = decodeCryptoPriceMessage({
      payload: {
        data: [{ timestamp: 1, value: 2 }, { timestamp: 3 }, { value: 4 }, null, "x"],
        symbol: "btc/usd",
      },
      type: "subscribe",
    });
    expect(frame?.points).toEqual([{ timestampMs: 1, fullAccuracyValue: null, value: "2" }]);
  });
});

describe("decodeCryptoPriceMessage — 杂帧容忍", () => {
  it.each([
    ["null", null],
    ["非对象", "PONG"],
    ["无 payload", { topic: "crypto_prices_chainlink", type: "update" }],
    ["payload 无 symbol", { payload: { timestamp: 1, value: 2 } }],
    ["增量缺时间戳", { payload: { symbol: "btc/usd", value: 2 } }],
    ["增量两个数值字段皆缺", { payload: { symbol: "btc/usd", timestamp: 1 } }],
  ])("%s → null（丢弃，不崩）", (_label, payload) => {
    expect(decodeCryptoPriceMessage(payload)).toBeNull();
  });
});
