import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { AssetCtx } from "./AssetCtx";
import { Ticker, tickerFromAssetCtx } from "./Ticker";

const CTX: AssetCtx = {
  dayNtlVlm: "123456.78",
  dayBaseVlm: "2.0075",
  funding: "0.0000125",
  openInterest: "1500.5",
  prevDayPx: "60000",
  markPx: "61500",
  midPx: "61498",
  oraclePx: "61490",
  premium: "0.0001",
};

describe("tickerFromAssetCtx（边界归一化）", () => {
  it("string 字段全部归一化为 BigNumber；null 语义字段保留 null", () => {
    const t = tickerFromAssetCtx("BTC", { ...CTX, midPx: null, premium: null });
    expect(t.coin).toBe("BTC");
    expect(t.markPx.toString()).toBe("61500");
    expect(t.funding.toString()).toBe("0.0000125");
    expect(t.midPx).toBeNull();
    expect(t.premium).toBeNull();
  });

  it("NaN / 空串守卫：非法数字串归一化为 0（不抛、不传染 NaN）", () => {
    const t = new Ticker({
      coin: "X",
      markPx: "abc",
      prevDayPx: "",
      funding: undefined,
      openInterest: "1",
      dayNtlVlm: "1",
      oraclePx: "1",
    });
    expect(t.markPx.isZero()).toBe(true);
    expect(t.prevDayPx.isZero()).toBe(true);
    expect(t.funding.isZero()).toBe(true);
  });

  it("统计值可用性保留非法值与真实零的区别", () => {
    const unavailable = new Ticker({
      coin: "X",
      markPx: "100",
      prevDayPx: "100",
      funding: "0",
      openInterest: "abc",
      dayNtlVlm: "Infinity",
      oraclePx: "100",
    });
    const zero = new Ticker({
      coin: "ZERO",
      markPx: "0",
      prevDayPx: "0",
      funding: "0",
      openInterest: "0",
      dayNtlVlm: "0",
      oraclePx: "0",
    });

    expect(unavailable.isDayNtlVlmAvailable).toBe(false);
    expect(unavailable.isOiUsdAvailable).toBe(false);
    expect(zero.isDayNtlVlmAvailable).toBe(true);
    expect(zero.isOiUsdAvailable).toBe(true);
  });

  // `dayBaseVlm` 是 HL 一等字段（REST 示例逐字含它），但官方 WS 类型块漏写过——
  // 缺失必须与真实 0 区分，否则 UI 会把「没这个字段」印成「今天零成交」。
  it("dayBaseVlm 搬运并区分缺失与真实零", () => {
    expect(tickerFromAssetCtx("BTC", CTX).dayBaseVlm.toString()).toBe("2.0075");
    expect(tickerFromAssetCtx("BTC", CTX).isDayBaseVlmAvailable).toBe(true);

    const { dayBaseVlm: _omitted, ...withoutBaseVlm } = CTX;
    const missing = tickerFromAssetCtx("BTC", withoutBaseVlm);
    expect(missing.isDayBaseVlmAvailable).toBe(false);
    expect(missing.dayBaseVlm.isZero()).toBe(true);

    const zeroBaseVlm = tickerFromAssetCtx("BTC", { ...CTX, dayBaseVlm: "0" });
    expect(zeroBaseVlm.isDayBaseVlmAvailable).toBe(true);
  });
});

describe("Ticker.dailyChange（markPx vs prevDayPx）", () => {
  it("涨：61500 vs 60000 同源产出绝对差与比率", () => {
    const change = tickerFromAssetCtx("BTC", CTX).dailyChange;

    expect(change?.diff.toString()).toBe("1500");
    expect(change?.ratio.toString()).toBe("0.025");
  });

  it("跌：mark 低于昨收时 diff 与 ratio 均为负", () => {
    const change = tickerFromAssetCtx("BTC", { ...CTX, markPx: "58800" }).dailyChange;

    expect(change?.diff.toString()).toBe("-1200");
    expect(change?.ratio.toString()).toBe("-0.02");
  });

  it("零：mark 等于昨收时 diff 与 ratio 均为零", () => {
    const change = tickerFromAssetCtx("BTC", { ...CTX, markPx: "60000" }).dailyChange;

    expect(change?.diff.isZero()).toBe(true);
    expect(change?.ratio.isZero()).toBe(true);
  });

  it("浮点漂移回归：0.3 - 0.1 保持十进制精确值", () => {
    const change = tickerFromAssetCtx("TEST", {
      ...CTX,
      markPx: "0.3",
      prevDayPx: "0.1",
    }).dailyChange;

    expect(change?.diff.toString()).toBe("0.2");
    expect(change?.ratio.toString()).toBe("2");
  });

  it.each([
    { name: "mark 非数字", markPx: "abc", prevDayPx: "60000" },
    { name: "mark 非有限值", markPx: "Infinity", prevDayPx: "60000" },
    { name: "prevDay 非数字", markPx: "61500", prevDayPx: "abc" },
    { name: "prevDay 非有限值", markPx: "61500", prevDayPx: "Infinity" },
    { name: "prevDay 为零", markPx: "61500", prevDayPx: "0" },
    { name: "prevDay 为负", markPx: "61500", prevDayPx: "-1" },
  ])("$name 时保持未就绪，不除零也不伪造零", ({ markPx, prevDayPx }) => {
    expect(tickerFromAssetCtx("BTC", { ...CTX, markPx, prevDayPx }).dailyChange).toBeNull();
  });
});

describe("Ticker.oiUsd", () => {
  it("= openInterest × markPx（全程 BigNumber）", () => {
    const t = tickerFromAssetCtx("BTC", CTX);
    expect(t.oiUsd.toString()).toBe(new BigNumber("1500.5").multipliedBy("61500").toString());
  });
});

describe("Ticker.funding8h（8 小时小数比率）", () => {
  it("正 funding 保持 BigNumber 精度并放大 8 倍", () => {
    const ticker = tickerFromAssetCtx("BTC", {
      ...CTX,
      funding: "0.00001234567890123456789",
    });

    expect(ticker.funding8h).toBeInstanceOf(BigNumber);
    expect(ticker.funding8h.toFixed()).toBe("0.00009876543120987654312");
  });

  it("负 funding 保留符号并放大 8 倍", () => {
    const ticker = tickerFromAssetCtx("BTC", { ...CTX, funding: "-0.0000125" });

    expect(ticker.funding8h.toFixed()).toBe("-0.0001");
  });
});

describe("Ticker.midDailyChange（midPx vs prevDayPx）", () => {
  it.each([
    ["110", "10", "0.1"],
    ["90", "-10", "-0.1"],
    ["100", "0", "0"],
  ])("mid %s 使用独立于 mark 的涨跌口径", (midPx, diff, ratio) => {
    const ticker = tickerFromAssetCtx("TEST", { ...CTX, midPx, prevDayPx: "100", markPx: "100" });
    expect(ticker.midDailyChange?.diff.toFixed()).toBe(diff);
    expect(ticker.midDailyChange?.ratio.toFixed()).toBe(ratio);
    expect(ticker.dailyChange?.ratio.toFixed()).toBe("0");
  });

  it("mark 无效不影响有效 mid；十进制减除保持 BigNumber 精度", () => {
    const ticker = tickerFromAssetCtx("TEST", {
      ...CTX,
      midPx: "0.3",
      prevDayPx: "0.1",
      markPx: "NaN",
    });
    expect(ticker.midDailyChange?.diff.toFixed()).toBe("0.2");
    expect(ticker.midDailyChange?.ratio.toFixed()).toBe("2");
  });

  it.each([null, "", "NaN", "Infinity", "-Infinity", "0", "-1"])(
    "mid %s 不可用时保持 null，不伪造零涨跌",
    (midPx) => {
      const ticker = tickerFromAssetCtx("TEST", { ...CTX, midPx, prevDayPx: "100" });
      expect(ticker.midDailyChange).toBeNull();
    },
  );

  it.each(["0", "-1", "NaN", "Infinity", "-Infinity"])(
    "昨日价格 %s 不可用时保持 null",
    (prevDayPx) => {
      const ticker = tickerFromAssetCtx("TEST", { ...CTX, midPx: "110", prevDayPx });
      expect(ticker.midDailyChange).toBeNull();
    },
  );
});
