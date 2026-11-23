/**
 * 报价映射——盯的是**一条会静默给出荒谬数字的边界**：`estToTokenBaseUnit` 是**目标币**的最小单位，
 * 按 pUSD 的 6 位去算，提 0.003 ETH 会显示成 3000000000000，而没有任何一层会报错。
 */
import { describe, expect, it } from "vitest";

import { mapWithdrawalQuote } from "./mapWithdrawalQuote";

const DTO = {
  estToTokenBaseUnit: "14491203",
  estInputUsd: 14.5,
  estOutputUsd: 14.488305,
  estCheckoutTimeMs: 25_000,
  estFeeBreakdown: { gasUsd: 0.01, appFeeUsd: 0.02, swapImpactUsd: 0.003, totalImpactUsd: 0.04 },
};

describe("mapWithdrawalQuote", () => {
  it("🔴 到账额按**目标币**的 decimals 归一（不是 pUSD 的 6 位）", () => {
    // USDC = 6 位。
    expect(mapWithdrawalQuote(DTO, 6)?.estReceive.toFixed()).toBe("14.491203");
    // ETH = 18 位：同一个线上值按 18 位算出来完全是另一个量级——这正是必须按目标币算的原因。
    expect(mapWithdrawalQuote(DTO, 18)?.estReceive.toFixed()).toBe("0.000000000014491203");
  });

  it("费用明细归一成内部结构；总额取上游口径，不自行相加", () => {
    const quote = mapWithdrawalQuote(DTO, 6);
    expect(quote?.fees.gasUsd.toFixed()).toBe("0.01");
    expect(quote?.fees.serviceUsd.toFixed()).toBe("0.02");
    expect(quote?.fees.swapImpactUsd.toFixed()).toBe("0.003");
    // 0.01 + 0.02 + 0.003 = 0.033 ≠ 0.04：上游的 total 还含我们没取的项（fill cost 等）。
    expect(quote?.fees.totalUsd.toFixed()).toBe("0.04");
  });

  it("🔴 DTO 不原样漏给壳（尤其 `maxSlippage`——我们无处可设滑点，渲出来就是承诺一个不存在的保护）", () => {
    const quote = mapWithdrawalQuote({ ...DTO, quoteId: "0xabc", maxSlippage: 0.01 } as never, 6);
    expect(quote).not.toBeNull();
    expect(Object.keys(quote as object)).not.toContain("quoteId");
    expect(Object.keys((quote as { fees: object }).fees)).toEqual([
      "gasUsd",
      "serviceUsd",
      "swapImpactUsd",
      "totalUsd",
    ]);
  });

  it("缺 `estToTokenBaseUnit` → 整个报价作废（不做部分兜底）", () => {
    expect(mapWithdrawalQuote({}, 6)).toBeNull();
    expect(mapWithdrawalQuote({ estToTokenBaseUnit: "  " }, 6)).toBeNull();
  });

  it("缺费用明细 → 各项兜 0（少显示一个费用项是安全的；到账额仍是上游真值）", () => {
    const quote = mapWithdrawalQuote({ estToTokenBaseUnit: "1000000" }, 6);
    expect(quote?.estReceive.toFixed()).toBe("1");
    expect(quote?.fees.totalUsd.toFixed()).toBe("0");
  });

  it("费用吃光本金 → 显式告警（真实数据，不编最小额下限）", () => {
    expect(mapWithdrawalQuote(DTO, 6)?.feesEatPrincipal).toBe(false);
    // 提 $1 到贵链：到账只剩 $0.2。
    const eaten = { ...DTO, estInputUsd: 1, estOutputUsd: 0.2 };
    expect(mapWithdrawalQuote(eaten, 6)?.feesEatPrincipal).toBe(true);
    // 一分钱都收不到。
    const zero = { ...DTO, estInputUsd: 1, estOutputUsd: 0 };
    expect(mapWithdrawalQuote(zero, 6)?.feesEatPrincipal).toBe(true);
  });
});
