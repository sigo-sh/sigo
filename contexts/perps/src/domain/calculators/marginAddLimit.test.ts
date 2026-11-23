import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { calcMaxAddableMargin, USDC_SPOT_TOKEN_INDEX } from "./marginAddLimit";

const bn = (v: string) => new BigNumber(v);

describe("calcMaxAddableMargin", () => {
  it("collateralTokenIndex 未知 → undefined（数据未齐，不得猜）", () => {
    const r = calcMaxAddableMargin({
      abstraction: "unifiedAccount",
      collateralTokenIndex: undefined,
      collateralAvailable: bn("100"),
      mainDexWithdrawable: bn("200"),
      dexWithdrawable: bn("300"),
    });
    expect(r).toBeUndefined();
  });

  it("unifiedAccount → spot 余额(collateral).total − hold", () => {
    const r = calcMaxAddableMargin({
      abstraction: "unifiedAccount",
      collateralTokenIndex: USDC_SPOT_TOKEN_INDEX,
      collateralAvailable: bn("528.1586"),
      mainDexWithdrawable: bn("1"),
      dexWithdrawable: bn("2"),
    });
    expect(r?.toFixed()).toBe("528.15"); // floor 2dp
  });

  it("portfolioMargin 同 unified 分支", () => {
    const r = calcMaxAddableMargin({
      abstraction: "portfolioMargin",
      collateralTokenIndex: 7, // 非 USDC 的 HIP-3 抵押币，unified 分支不看 token
      collateralAvailable: bn("12.345"),
      mainDexWithdrawable: bn("1"),
      dexWithdrawable: bn("2"),
    });
    expect(r?.toFixed()).toBe("12.34");
  });

  it("dexAbstraction + USDC 抵押 → 主 DEX clearinghouse.withdrawable", () => {
    const r = calcMaxAddableMargin({
      abstraction: "dexAbstraction",
      collateralTokenIndex: USDC_SPOT_TOKEN_INDEX,
      collateralAvailable: bn("999"), // 本分支不该被采用
      mainDexWithdrawable: bn("64.999"),
      dexWithdrawable: bn("1"),
    });
    expect(r?.toFixed()).toBe("64.99");
  });

  it("dexAbstraction + 非 USDC 抵押 → spot 余额(collateral).total − hold", () => {
    const r = calcMaxAddableMargin({
      abstraction: "dexAbstraction",
      collateralTokenIndex: 7,
      collateralAvailable: bn("40.126"),
      mainDexWithdrawable: bn("999"), // 本分支不该被采用
      dexWithdrawable: bn("1"),
    });
    expect(r?.toFixed()).toBe("40.12");
  });

  it("standard（disabled）→ 该 dex 自己的 clearinghouse.withdrawable", () => {
    const r = calcMaxAddableMargin({
      abstraction: "disabled",
      collateralTokenIndex: USDC_SPOT_TOKEN_INDEX,
      collateralAvailable: bn("999"), // 本分支不该被采用
      mainDexWithdrawable: bn("888"), // 本分支不该被采用（即便是 USDC 抵押）
      dexWithdrawable: bn("17.999"),
    });
    expect(r?.toFixed()).toBe("17.99");
  });

  it("standard（default，legacy 兼容）→ 同 disabled 走该 dex 自己的 withdrawable", () => {
    const r = calcMaxAddableMargin({
      abstraction: "default",
      collateralTokenIndex: 7,
      collateralAvailable: bn("999"),
      mainDexWithdrawable: bn("888"),
      dexWithdrawable: bn("5.5"),
    });
    expect(r?.toFixed()).toBe("5.5");
  });

  it("floor 不进：2 位以内原样，超出向下舍", () => {
    const r = calcMaxAddableMargin({
      abstraction: "unifiedAccount",
      collateralTokenIndex: USDC_SPOT_TOKEN_INDEX,
      collateralAvailable: bn("10.009999"),
      mainDexWithdrawable: bn("0"),
      dexWithdrawable: bn("0"),
    });
    expect(r?.toFixed()).toBe("10"); // 10.009999 floor 2dp = 10.00
  });

  it("负值（spot 余额为负，如 portfolio margin 借贷）原样舍位，不钳 0", () => {
    const r = calcMaxAddableMargin({
      abstraction: "portfolioMargin",
      collateralTokenIndex: USDC_SPOT_TOKEN_INDEX,
      collateralAvailable: bn("-3.456"),
      mainDexWithdrawable: bn("0"),
      dexWithdrawable: bn("0"),
    });
    expect(r?.toFixed()).toBe("-3.46"); // ROUND_FLOOR 向 −∞ 舍（绝对值增大）——不得高估负向可用额
  });
});
