/**
 * `solveLiquidationPrice` —— 官方前端求解器镜像的 worked examples（ADR-0101）。
 *
 * 与 `LiquidationCalculator.test.ts`（gitbook 裸公式）分文件：两者是**两个不同的出口**，
 * 前者才是预估强平价的口径，混在一处会让「哪个是判官」再次含糊。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { solveLiquidationPrice } from "./LiquidationCalculator";

/** 单 tier 夹具（真实分档见 `marginTiers.integration.test.ts`；本文件只验求解器本身）。 */
function single(maxLeverage: number) {
  return [{ lowerBound: new BigNumber(0), maxLeverage }];
}

describe("solveLiquidationPrice — 官方求解器镜像（ADR-0101）", () => {
  it("净持仓 0 → null（净仓不存在，UI 印 N/A；不是价格 0）", () => {
    expect(
      solveLiquidationPrice({
        markPrice: "1880",
        side: "long",
        liveAccountValue: "1000",
        totalNotional: "0",
        absPosition: "0",
        leverage: 20,
        tiers: single(25),
      }),
    ).toBeNull();
  });

  it("初始保证金地板 binding 时强平价对 size 免疫（SIGLA-66 那条假绿的成因）", () => {
    const at = (absPosition: string, totalNotional: string) =>
      solveLiquidationPrice({
        markPrice: "1880",
        side: "short",
        liveAccountValue: "13.28",
        totalNotional,
        absPosition,
        leverage: 20,
        tiers: single(25),
      });

    // 净仓 0.2：ntl=376 → av = max(13.28, 376/20=18.8) = 18.8（地板 binding）
    expect(at("0.2", "376")?.decimalPlaces(4).toFixed()).toBe("1935.2941");
    // 地板 binding 后 size 再翻一倍，答案一模一样——正是它让「净仓 0.2 错算成 0.1」看着像对的。
    expect(at("0.4", "752")?.decimalPlaces(4).toFixed()).toBe("1935.2941");
    // 而 0.1 张时地板未 binding（18.8 → 9.4 < 13.28），答案不同：假绿只在特定区间成立。
    expect(at("0.1", "188")?.decimalPlaces(4).toFixed()).toBe("1973.3333");
  });

  it("liveAccountValue 顶穿地板后，答案随账户净值走", () => {
    // av = max(10000, 18.8) = 10000；mm = 376×0.02 = 7.52；denom = 1+0.02 = 1.02
    // liq = 1880 + (10000 − 7.52)/0.2/1.02
    expect(
      solveLiquidationPrice({
        markPrice: "1880",
        side: "short",
        liveAccountValue: "10000",
        totalNotional: "376",
        absPosition: "0.2",
        leverage: 20,
        tiers: single(25),
      })
        ?.decimalPlaces(4)
        .toFixed(),
    ).toBe("50862.7451");
  });

  it("long 侧 denom = 1 − mmr；解 ≤ 0 时判无解而不是返回负价", () => {
    const at = (liveAccountValue: string) =>
      solveLiquidationPrice({
        markPrice: "1880",
        side: "long",
        liveAccountValue,
        totalNotional: "376",
        absPosition: "0.2",
        leverage: 20,
        tiers: single(25),
      });

    // av=300：liq = 1880 − (300 − 7.52)/0.2/0.98
    expect(at("300")?.decimalPlaces(4).toFixed()).toBe("387.7551");
    // av=500：解为负（保证金足够厚，当前价格区间不可清算）→ null
    expect(at("500")).toBeNull();
    expect(at("1000000")).toBeNull();
  });

  it("tier 自洽循环：解落不回本档就换档", () => {
    // 两档 [0, 50x) / [1,000,000, 10x]；净仓 40 张 @ mark 50000 → ntl = 2,000,000 落第二档。
    const tiers = [
      { lowerBound: new BigNumber(0), maxLeverage: 50 },
      { lowerBound: new BigNumber(1_000_000), maxLeverage: 10 },
    ];
    // 地板取「按 notional 选中的那一档」的 maxLeverage：av = max(120000, 2,000,000/min(20,10)) = 200,000
    // 第一档试解：mm = 20,000、denom = 0.99 → liq = 45454.55 → 名义 1,818,182 ≥ 1,000,000 ⇒ 落不回第一档
    // 第二档：mm = 2,000,000×0.05 − 40,000 = 60,000、denom = 0.95 → liq = 46315.79 → 名义 1,852,632 自洽
    expect(
      solveLiquidationPrice({
        markPrice: "50000",
        side: "long",
        liveAccountValue: "120000",
        totalNotional: "2000000",
        absPosition: "40",
        leverage: 20,
        tiers,
      })
        ?.decimalPlaces(4)
        .toFixed(),
    ).toBe("46315.7895");
  });
});
