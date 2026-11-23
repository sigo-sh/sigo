import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../entities/PerpMarket";
import { resolveChaseBoundary } from "./chaseBoundary";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const bbo = { bid: new BigNumber("1990"), ask: new BigNumber("2010") };

describe("resolveChaseBoundary", () => {
  it.each([
    { side: "buy" as const, unit: "percent" as const, value: "2", expected: "2029.8" },
    { side: "sell" as const, unit: "percent" as const, value: "2", expected: "1969.8" },
    { side: "buy" as const, unit: "absolute" as const, value: "40", expected: "2030" },
    { side: "sell" as const, unit: "absolute" as const, value: "40", expected: "1970" },
  ])("$side + $unit 按启动参考价折算", ({ side, unit, value, expected }) => {
    expect(
      resolveChaseBoundary({
        market,
        side,
        bbo,
        enabled: true,
        unit,
        value,
      }),
    ).toEqual({ boundaryPrice: expected, distanceExceeded: false, valid: true });
  });

  it("超过参考价 5% 触发硬闸，正好 5% 放行", () => {
    const resolve = (value: string) =>
      resolveChaseBoundary({
        market,
        side: "buy",
        bbo,
        enabled: true,
        unit: "percent",
        value,
      });

    expect(resolve("5").distanceExceeded).toBe(false);
    expect(resolve("5.01").distanceExceeded).toBe(true);
  });

  it("关闭时无限追，空值不参与折算", () => {
    expect(
      resolveChaseBoundary({
        market,
        side: "buy",
        bbo,
        enabled: false,
        unit: "percent",
        value: "",
      }),
    ).toEqual({ boundaryPrice: null, distanceExceeded: false, valid: true });
  });

  // SIGLA-1315：距离留空 / 非数字 / 非正数按官方口径视为无上限，不再是无效输入。
  it.each(["", "abc", "0", "-1"])("开启时距离 %s（空或非正）按无上限放行", (value) => {
    expect(
      resolveChaseBoundary({ market, side: "buy", bbo, enabled: true, unit: "percent", value }),
    ).toEqual({ boundaryPrice: null, distanceExceeded: false, valid: true });
  });

  it("开启但 BBO 尚不可用时拒绝启动", () => {
    expect(
      resolveChaseBoundary({
        market,
        side: "buy",
        bbo: undefined,
        enabled: true,
        unit: "percent",
        value: "1",
      }),
    ).toEqual({ boundaryPrice: null, distanceExceeded: false, valid: false });
  });

  it("卖侧绝对距离会让边界价非正时拒绝启动", () => {
    expect(
      resolveChaseBoundary({
        market,
        side: "sell",
        bbo,
        enabled: true,
        unit: "absolute",
        value: "2010",
      }),
    ).toEqual({ boundaryPrice: null, distanceExceeded: true, valid: false });
  });
});
