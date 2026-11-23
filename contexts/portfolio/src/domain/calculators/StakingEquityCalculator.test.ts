import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { SpotUsdcMarketIndex } from "@sigla/spot/testing";

import { hypeUsdcMark, stakingAccountHype, stakingEquityUsdc } from "./StakingEquityCalculator";

const MARK = new BigNumber("56.537");

function holdings(delegatedHype: string, undelegatedHype: string, pendingWithdrawalHype: string) {
  return { delegatedHype, undelegatedHype, pendingWithdrawalHype };
}

describe("stakingEquityUsdc", () => {
  it("只有委托中：delegated × HYPE mark（0x7FEA 实测 0.1 × 56.537 = 5.6537）", () => {
    expect(stakingEquityUsdc(holdings("0.1", "0.0", "0.0"), MARK)?.toFixed()).toBe("5.6537");
  });

  it("未委托（Staking Balance）与委托中一起计入", () => {
    expect(stakingEquityUsdc(holdings("0.1", "0.25", "0.0"), MARK)?.toFixed()).toBe("19.78795");
  });

  it("待提取队列中的 HYPE 一并计入", () => {
    expect(stakingEquityUsdc(holdings("0.1", "0.25", "0.4"), MARK)?.toFixed()).toBe("42.40275");
  });

  it("只剩待提取（已全部解委托并发起提取）仍按待提取估值", () => {
    expect(stakingEquityUsdc(holdings("0.0", "0.0", "1.5"), MARK)?.toFixed()).toBe("84.8055");
  });

  it("全程 BigNumber：wire 原值的全精度不被浮点截断", () => {
    expect(
      stakingEquityUsdc(
        holdings("0.12345678", "0.00000001", "0.0"),
        new BigNumber("39.508"),
      )?.toFixed(),
    ).toBe("4.87753085932");
  });

  it("staking 账户为空：真实零，无需 HYPE 价", () => {
    expect(stakingEquityUsdc(holdings("0.0", "0.0", "0.0"), undefined)?.toFixed()).toBe("0");
  });

  it("持有 HYPE 但价格缺帧 ⇒ unknown，不当零", () => {
    expect(stakingEquityUsdc(holdings("0.1", "0.0", "0.0"), undefined)).toBeUndefined();
  });

  it("价格非正 ⇒ unknown", () => {
    expect(stakingEquityUsdc(holdings("0.1", "0.0", "0.0"), new BigNumber(0))).toBeUndefined();
  });

  it("任一数量非有限 ⇒ unknown，不把损坏数据当零", () => {
    expect(stakingEquityUsdc(holdings("abc", "0.0", "0.0"), MARK)).toBeUndefined();
    expect(stakingEquityUsdc(holdings("0.1", "0.0", "NaN"), MARK)).toBeUndefined();
  });
});

describe("stakingAccountHype", () => {
  it("Staking Account = 未委托 + 委托中 + 待提取（官方 Portfolio 统计卡同一个和）", () => {
    expect(stakingAccountHype(holdings("0.1", "0.25", "0.4"))?.toFixed()).toBe("0.75");
  });

  it("0x7FEA testnet：只有委托中的 0.1 HYPE", () => {
    expect(stakingAccountHype(holdings("0.1", "0.0", "0.0"))?.toFixed()).toBe("0.1");
  });

  it("全程 BigNumber：wire 原值全精度相加不走浮点", () => {
    expect(stakingAccountHype(holdings("0.1", "0.2", "0.00000001"))?.toFixed()).toBe("0.30000001");
  });

  it("任一数量非有限 ⇒ unknown，不把损坏数据当零", () => {
    expect(stakingAccountHype(holdings("abc", "0.0", "0.0"))).toBeUndefined();
  });
});

describe("hypeUsdcMark", () => {
  const index = new SpotUsdcMarketIndex([
    { name: "HYPE", tokenIdx: 1105, quoteTokenIdx: 0, wsCoin: "@1035" },
    { name: "PURR", tokenIdx: 1, quoteTokenIdx: 0, wsCoin: "PURR/USDC" },
  ]);

  it("取 HYPE/USDC 直报价——与 Trading Equity 估 spot HYPE 同一帧同一价", () => {
    const valuation = index.valuationWith((wsCoin) =>
      wsCoin === "@1035" ? new BigNumber("39.508") : undefined,
    );
    expect(hypeUsdcMark(valuation)?.toFixed()).toBe("39.508");
  });

  it("HYPE 价缺帧 ⇒ undefined", () => {
    expect(hypeUsdcMark(index.valuationWith(() => undefined))).toBeUndefined();
  });

  it("拓扑里没有 HYPE ⇒ undefined", () => {
    const noHype = new SpotUsdcMarketIndex([
      { name: "PURR", tokenIdx: 1, quoteTokenIdx: 0, wsCoin: "PURR/USDC" },
    ]);
    expect(hypeUsdcMark(noHype.valuationWith(() => new BigNumber(1)))).toBeUndefined();
  });
});
