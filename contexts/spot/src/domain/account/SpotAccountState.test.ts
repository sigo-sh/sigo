import { describe, expect, it } from "vitest";

import { decodeSpotLendingSupplyMetadata, SpotAccountState } from "./SpotAccountState";

describe("SpotAccountState PM 协议归一化", () => {
  it("保留有效服务端值并通过余额 coin 映射 USDC token", () => {
    const state = new SpotAccountState(
      {
        balances: [{ coin: "USDC", token: 7, total: "10", hold: "0", entryNtl: "0" }],
        portfolioMarginRatio: "0.8",
        tokenToPortfolioBorrowRatio: [
          [7, "1.2"],
          [150, "0.5"],
        ],
      },
      "testnet",
    );

    expect(state.portfolioMarginRatio?.toFixed()).toBe("0.8");
    expect(state.usdcToken).toBe(7);
    expect(state.portfolioBorrowRatios.get(7)?.toFixed()).toBe("1.2");
    expect(state.availableBalance(7)?.toFixed()).toBe("10");
    expect(state.availableBalance(999)).toBeNull();
  });

  it("无效 PM ratio 与 token ratio 保持 unavailable，不降级为零", () => {
    const state = new SpotAccountState(
      {
        balances: [{ coin: "USDC", token: 0, total: "10", hold: "0", entryNtl: "0" }],
        portfolioMarginRatio: "not-a-number",
        tokenToPortfolioBorrowRatio: [
          [0, "-0.1"],
          [150, "NaN"],
        ],
      },
      "testnet",
    );

    expect(state.portfolioMarginRatio).toBeUndefined();
    expect(state.portfolioBorrowRatios.size).toBe(0);
  });

  // SIGLA-702：WS `spotState` 下发用户历史持有过的全部 token（testnet 实测 21 条里 18 条是
  // `total=0 hold=0` 的 dust），官方前端只展示非零行；但按 token index 反查的路径（USDC token、
  // 可用额、到账确认）不能因此丢行。
  it("零余额 dust 不进展示集合，但按 token 反查仍命中", () => {
    const state = new SpotAccountState(
      {
        balances: [
          { coin: "USDC", token: 0, total: "0.0", hold: "0.0", entryNtl: "0" },
          { coin: "HYPE", token: 150, total: "10", hold: "0", entryNtl: "0" },
          { coin: "TZERO", token: 900, total: "0", hold: "0", entryNtl: "0" },
          // 全额挂单占用：total=0 但 hold>0，不是 dust，照常展示。
          { coin: "PURR", token: 901, total: "0", hold: "5", entryNtl: "0" },
        ],
        tokenToPortfolioBorrowRatio: [],
      },
      "testnet",
    );

    expect(state.balances.map((balance) => balance.coin)).toEqual(["HYPE", "PURR"]);
    expect(state.usdcToken).toBe(0);
    expect(state.balanceOf(900)?.total.toFixed()).toBe("0");
    expect(state.availableBalance(0)?.toFixed()).toBe("0");
    expect(state.balanceOf(999)).toBeNull();
  });

  // SIGLA-1021：余额行发布 Spot Token Display Name，L1 名 `coin` 仍是协议身份（ADR-0167）。
  it("余额行按网络发布显示名，coin 保持 L1 名", () => {
    const balances = [
      { coin: "TZERO", token: 1204, total: "5", hold: "0", entryNtl: "5" },
      { coin: "HYPE", token: 1105, total: "1", hold: "0", entryNtl: "1" },
    ];
    const testnet = new SpotAccountState({ balances, tokenToPortfolioBorrowRatio: [] }, "testnet");
    const mainnet = new SpotAccountState({ balances, tokenToPortfolioBorrowRatio: [] }, "mainnet");

    expect(testnet.balances.map((balance) => [balance.coin, balance.displayName])).toEqual([
      ["TZERO", "USDT"],
      ["HYPE", "HYPE"],
    ]);
    expect(mainnet.balanceOf(1204)?.displayName).toBe("TZERO");
  });

  it("任一 lending metadata 无效时整份 LTV 输入保持 unavailable", () => {
    expect(
      decodeSpotLendingSupplyMetadata([
        { token: 150, oraclePx: "25", ltv: "0.5" },
        { token: 197, oraclePx: "70000", ltv: "1.1" },
      ]),
    ).toBeUndefined();
  });
});
