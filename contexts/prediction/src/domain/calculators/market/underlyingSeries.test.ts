import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { UnderlyingPricePoint } from "../../entities/UnderlyingPricePoint";
import {
  appendCurvePoint,
  isWithinWindow,
  MAX_CURVE_POINTS,
  parseUnderlyingFeedKey,
  underlyingFeedKey,
  underlyingXDomain,
  underlyingYDomain,
  windowStartMs,
} from "./underlyingSeries";

const point = (timestampMs: number, price: number): UnderlyingPricePoint => ({
  timestampMs,
  price: new BigNumber(price),
});

describe("windowStartMs", () => {
  it("🔴 用 endDate − cadence，**不用** Gamma 的 startDate —— 真实数据里两者差整整一天", () => {
    // btc-updown-5m-1784601600 的实测响应：startDate 是**上架时刻**，与窗口起点差 ~24h。
    // slug 后缀 1784601600（秒）才是窗口起点，与 endDate − 5m 逐秒吻合。
    const startDate = "2026-07-20T02:47:30Z"; // 上架时刻 —— 谁拿它当窗口起点，这条会红
    const endDate = "2026-07-21T02:45:00Z";

    const derived = windowStartMs(endDate, "5M");
    expect(derived).toBe(1784601600 * 1000);

    // 坐实「差整整一天」这个坑本身。
    const startDateMs = Date.parse(startDate);
    expect(Math.abs(derived! - startDateMs)).toBeGreaterThan(23 * 60 * 60_000);
  });

  it.each([
    ["5M", 5 * 60_000],
    ["15M", 15 * 60_000],
    ["1H", 60 * 60_000],
    ["4h", 4 * 60 * 60_000],
    ["daily", 24 * 60 * 60_000],
  ])("%s 窗口长度 = %d ms", (cadence, duration) => {
    const endDate = "2026-07-21T02:45:00Z";
    expect(windowStartMs(endDate, cadence)).toBe(Date.parse(endDate) - duration);
  });

  it("cadence 未知 / endDate 缺失或非法 → null（不往下传 NaN）", () => {
    expect(windowStartMs("2026-07-21T02:45:00Z", "weekly")).toBeNull();
    expect(windowStartMs("2026-07-21T02:45:00Z", null)).toBeNull();
    expect(windowStartMs(null, "5M")).toBeNull();
    expect(windowStartMs("not-a-date", "5M")).toBeNull();
  });
});

describe("underlyingFeedKey / parseUnderlyingFeedKey", () => {
  const START = 1784601600000;
  const END = START + 5 * 60_000;

  it("复合键随窗口变 ⇒ 换窗口自动得到干净 buffer", () => {
    expect(underlyingFeedKey("btc/usd", START, END)).toBe(`btc/usd@${START}@${END}`);
    expect(underlyingFeedKey("btc/usd", START, END)).not.toBe(
      underlyingFeedKey("btc/usd", START + 300_000, END + 300_000),
    );
  });

  it("同窗口不同 symbol 也不撞键", () => {
    expect(underlyingFeedKey("btc/usd", START, END)).not.toBe(
      underlyingFeedKey("eth/usd", START, END),
    );
  });

  it("往返：parse 还原出 symbol 与窗口边界（symbol 里的 `/` 不影响分段）", () => {
    expect(parseUnderlyingFeedKey(underlyingFeedKey("btc/usd", START, END))).toEqual({
      symbol: "btc/usd",
      windowStartMs: START,
      windowEndMs: END,
    });
  });

  it.each([
    ["段数不对", "btc/usd@123"],
    ["空 symbol", "@1@2"],
    ["边界非数字", "btc/usd@abc@2"],
    ["空串", ""],
  ])("%s → null（feed 据此不接线，别拿 NaN 当窗口边界）", (_label, key) => {
    expect(parseUnderlyingFeedKey(key)).toBeNull();
  });
});

describe("isWithinWindow", () => {
  const START = 1784601600000;
  const END = START + 5 * 60_000;
  const p = (t: number) => point(t, 1);

  it("两端都是闭区间（起点当刻、终点当刻都算窗口内）", () => {
    expect(isWithinWindow(p(START), START, END)).toBe(true);
    expect(isWithinWindow(p(END), START, END)).toBe(true);
  });

  it("早于起点 = 上一窗口的尾巴（回填常跨边界）→ 剔除", () => {
    expect(isWithinWindow(p(START - 1), START, END)).toBe(false);
  });

  it("晚于终点 = 本窗口已结束后仍在流的行情 → 剔除（曲线就此冻结）", () => {
    expect(isWithinWindow(p(END + 1), START, END)).toBe(false);
  });
});

describe("underlyingXDomain", () => {
  it("跨度足够时就用数据自身的首末点（随数据延展，不钉死整窗）", () => {
    const points = [point(1_000_000, 1), point(1_000_000 + 90_000, 2)];
    expect(underlyingXDomain(points)).toEqual([1_000_000, 1_090_000]);
  });

  it("跨度不足 60s → 以末点为右端向左补足下限", () => {
    const points = [point(1_000_000, 1), point(1_010_000, 2)];
    expect(underlyingXDomain(points)).toEqual([1_010_000 - 60_000, 1_010_000]);
  });

  it("单点 → 仍给 60s 跨度（不把一个点画成满屏）", () => {
    expect(underlyingXDomain([point(5_000_000, 1)])).toEqual([5_000_000 - 60_000, 5_000_000]);
  });

  it("空数据 → 稳定占位跨度，不除零", () => {
    const [min, max] = underlyingXDomain([]);
    expect(max - min).toBe(60_000);
  });
});

describe("underlyingYDomain", () => {
  it("🔴 beat 价远在数据区间之外时仍被纳入 —— 参考线永远可见（US 7）", () => {
    // 这条锁死 PRD D1。曲线在 65000 附近，beat 在 60000 —— 若不纳入，参考线直接跑出可视区，
    // 而「曲线在线上方还是下方」正是这一页的全部语义。
    const points = [point(1, 65_000), point(2, 65_100)];
    const [min, max] = underlyingYDomain(points, 60_000);
    expect(min).toBeLessThanOrEqual(60_000);
    expect(max).toBeGreaterThanOrEqual(65_100);
  });

  it("beat 价在数据上方越界时同样纳入", () => {
    const points = [point(1, 65_000), point(2, 65_100)];
    const [min, max] = underlyingYDomain(points, 70_000);
    expect(max).toBeGreaterThanOrEqual(70_000);
    expect(min).toBeLessThanOrEqual(65_000);
  });

  it("beat 为 null（未开始态）→ 只按数据取域，不塞 0", () => {
    const points = [point(1, 65_000), point(2, 65_100)];
    const [min, max] = underlyingYDomain(points, null);
    expect(min).toBeGreaterThan(60_000); // 没有把 0 或 beat 混进来
    expect(max).toBeGreaterThanOrEqual(65_100);
  });

  it("全等值（单点 / 平线）不退化成零跨度", () => {
    const [min, max] = underlyingYDomain([point(1, 100)], 100);
    expect(max).toBeGreaterThan(min);
  });

  it("数据与 beat 全缺 → 占位域，不抛", () => {
    expect(underlyingYDomain([], null)).toEqual([0, 1]);
  });
});

describe("appendCurvePoint", () => {
  it("正常追加", () => {
    const points = appendCurvePoint([point(1, 10)], point(2, 20));
    expect(points).toHaveLength(2);
    expect(points[1]!.price.toFixed()).toBe("20");
  });

  it("超上限从**头部**丢弃（保留最近的窗口）", () => {
    let points: readonly UnderlyingPricePoint[] = [];
    for (let i = 0; i < MAX_CURVE_POINTS + 50; i += 1)
      points = appendCurvePoint(points, point(i, i));
    expect(points).toHaveLength(MAX_CURVE_POINTS);
    expect(points[0]!.timestampMs).toBe(50); // 头部 50 个已丢
    expect(points[points.length - 1]!.timestampMs).toBe(MAX_CURVE_POINTS + 49);
  });

  it("迟到的旧点直接丢弃，不插队重排", () => {
    const base = [point(10, 1), point(20, 2)];
    expect(appendCurvePoint(base, point(15, 99))).toBe(base); // 同一引用 = 原样返回
  });

  it("同一时刻的后到点替换前一点（同秒修正值取新的）", () => {
    const points = appendCurvePoint([point(10, 1), point(20, 2)], point(20, 222));
    expect(points).toHaveLength(2);
    expect(points[1]!.price.toFixed()).toBe("222");
  });
});
