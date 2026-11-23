import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  convertChaseDistance,
  projectChaseBoundaryPreview,
  resolveChaseBoundary,
} from "./chaseBoundary";
import type { ChaseMarket } from "./chasePriceDecision";

const market: ChaseMarket = {
  chaseKey: "perp:ETH",
  displayName: "ETH-USDC",
  marketType: "perp",
  szDecimals: 4,
  priceMaxDecimals: 2,
  formatOfficialPrice: (value) => new BigNumber(value).toFixed(),
  formatOfficialPriceFormatted: (value) => new BigNumber(value).toFixed(),
  formatSize: (value) => new BigNumber(value).toFixed(),
  formatSizeFormatted: (value) => new BigNumber(value).toFixed(),
  roundToValidTick: (value, side) =>
    new BigNumber(value).toFixed(1, side === "buy" ? BigNumber.ROUND_FLOOR : BigNumber.ROUND_CEIL),
};

describe("projectChaseBoundaryPreview", () => {
  it.each([
    ["buy", "maxBid"],
    ["sell", "minAsk"],
  ] as const)("%s 侧发布明确的 %s 展示语义", (side, label) => {
    expect(projectChaseBoundaryPreview(side, "1902.8")).toEqual({
      label,
      boundaryPrice: "1902.8",
    });
  });

  it("没有绝对边界时不发布预览", () => {
    expect(projectChaseBoundaryPreview("buy", null)).toBeNull();
  });
});

describe("resolveChaseBoundary", () => {
  const bbo = { bid: new BigNumber("1896.9"), ask: new BigNumber("2000") };

  it.each(["", "0", "-1"])("开关开、距离为 %s（空或非正）时按无上限放行（官方口径）", (value) => {
    expect(
      resolveChaseBoundary({ market, side: "buy", bbo, enabled: true, unit: "percent", value }),
    ).toEqual({ boundaryPrice: null, distanceExceeded: false, valid: true });
  });

  it("开关开、BBO 未到时仍判无效（行情未就绪，与距离是否填写无关）", () => {
    expect(
      resolveChaseBoundary({
        market,
        side: "buy",
        bbo: undefined,
        enabled: true,
        unit: "percent",
        value: "",
      }),
    ).toEqual({ boundaryPrice: null, distanceExceeded: false, valid: false });
  });
});

describe("convertChaseDistance", () => {
  it("单位换算结果最多保留 2 位小数", () => {
    expect(
      convertChaseDistance({
        market,
        side: "buy",
        bbo: { bid: new BigNumber("2455.9"), ask: new BigNumber("2456") },
        from: "absolute",
        to: "percent",
        value: "6",
      }),
    ).toEqual({ kind: "converted", value: "0.24" });
  });

  it.each([
    {
      side: "buy" as const,
      from: "absolute" as const,
      to: "percent" as const,
      value: "6",
      expected: "0.32",
    },
    {
      side: "sell" as const,
      from: "absolute" as const,
      to: "percent" as const,
      value: "6",
      expected: "0.3",
    },
    {
      side: "buy" as const,
      from: "percent" as const,
      to: "absolute" as const,
      value: "0.32",
      expected: "6.07",
    },
    {
      side: "sell" as const,
      from: "percent" as const,
      to: "absolute" as const,
      value: "0.3",
      expected: "6",
    },
  ])(
    "$side 使用对应 BBO 把 $value $from 换成最多 2 位小数的 $to",
    ({ side, from, to, value, expected }) => {
      const bbo = { bid: new BigNumber("1896.9"), ask: new BigNumber("2000") };
      const conversion = convertChaseDistance({ market, side, bbo, from, to, value });

      expect(conversion).toEqual({ kind: "converted", value: expected });
      expect(
        resolveChaseBoundary({ market, side, bbo, enabled: true, unit: from, value }).boundaryPrice,
      ).toBe(
        resolveChaseBoundary({
          market,
          side,
          bbo,
          enabled: true,
          unit: to,
          value: conversion.kind === "converted" ? conversion.value : "",
        }).boundaryPrice,
      );
    },
  );

  it.each(["", "abc", "0", "-1"])("无效输入 %s 原样保留", (value) => {
    expect(
      convertChaseDistance({
        market,
        side: "buy",
        bbo: undefined,
        from: "percent",
        to: "absolute",
        value,
      }),
    ).toEqual({ kind: "preserve" });
  });

  it("有效输入缺少对应 side 的 BBO 时不可换算", () => {
    expect(
      convertChaseDistance({
        market,
        side: "sell",
        bbo: { bid: new BigNumber("1896.9"), ask: undefined },
        from: "percent",
        to: "absolute",
        value: "1",
      }),
    ).toEqual({ kind: "unavailable" });
  });

  it("数值有效但会产生非正边界时按无效输入原样保留", () => {
    expect(
      convertChaseDistance({
        market,
        side: "sell",
        bbo: { bid: new BigNumber("99.9"), ask: new BigNumber("100") },
        from: "absolute",
        to: "percent",
        value: "100",
      }),
    ).toEqual({ kind: "preserve" });
  });
});

describe("resolveChaseBoundary 取整方向（SIGLA-1124：朝收紧方向，刻意偏离官方四舍五入）", () => {
  const bbo = { bid: new BigNumber("100"), ask: new BigNumber("100") };
  const resolve = (side: "buy" | "sell", value: string) =>
    resolveChaseBoundary({ market, side, bbo, enabled: true, unit: "absolute", value })
      .boundaryPrice;

  it("买侧 raw 下一位 ≥5 仍向下（Max Bid 不越过用户距离）", () => {
    // raw 100.16：四舍五入会是 100.2，收紧取整必须是 100.1
    expect(resolve("buy", "0.16")).toBe("100.1");
  });

  it("卖侧 raw 下一位 ≥5 仍向上（Min Ask 不越过用户距离）", () => {
    // raw 99.84：四舍五入会是 99.8，收紧取整必须是 99.9
    expect(resolve("sell", "0.16")).toBe("99.9");
  });

  it("raw 正好落在 tick 上时不变", () => {
    expect(resolve("buy", "0.2")).toBe("100.2");
    expect(resolve("sell", "0.2")).toBe("99.8");
  });

  it("把 input.side 原样传给 roundToValidTick", () => {
    const sides: string[] = [];
    const recording: ChaseMarket = {
      ...market,
      roundToValidTick: (value, side) => {
        sides.push(side);
        return new BigNumber(value).toFixed();
      },
    };
    for (const side of ["buy", "sell"] as const) {
      resolveChaseBoundary({
        market: recording,
        side,
        bbo,
        enabled: true,
        unit: "absolute",
        value: "1",
      });
    }
    expect(sides).toEqual(["buy", "sell"]);
  });
});
