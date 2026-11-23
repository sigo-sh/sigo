import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { NO_PNL_BLANKING, SpotBalance, type SpotPnlBlankContext } from "./SpotBalance";

const BASE = { coin: "HYPE", token: 150, total: "10", hold: "3", entryNtl: "0" } as const;

describe("SpotBalance.available（官方 B5：total − hold）", () => {
  it("永远只扣 hold —— 下单/划转/报价可用额的口径", () => {
    expect(new SpotBalance(BASE).available.toFixed()).toBe("7");
  });

  it("即使 wire 下发了 spotHold 也不改口径", () => {
    expect(new SpotBalance({ ...BASE, spotHold: "1" }).available.toFixed()).toBe("7");
  });
});

describe("SpotBalance.spotAvailable（官方 z5：total − (spotHold ?? hold)）", () => {
  it("wire 未下发 spotHold（分离账户）时与 available 完全一致", () => {
    const balance = new SpotBalance(BASE);

    expect(balance.spotHold).toBeNull();
    expect(balance.spotAvailable.toFixed()).toBe(balance.available.toFixed());
  });

  it("wire 下发 spotHold（unified account）时改扣 spotHold —— 与 available 分叉", () => {
    const balance = new SpotBalance({ ...BASE, spotHold: "1" });

    expect(balance.spotHold?.toFixed()).toBe("1");
    expect(balance.spotAvailable.toFixed()).toBe("9");
    expect(balance.available.toFixed()).toBe("7");
  });

  it("spotHold 为 0 时按 0 扣，不回落 hold", () => {
    expect(new SpotBalance({ ...BASE, spotHold: "0" }).spotAvailable.toFixed()).toBe("10");
  });
});

describe("SpotBalance.pnl / roe（官方 bundle 行渲染：entryNtl==0 / unified+dex 保证金 / PM+borrowLend 留空）", () => {
  const priced = { ...BASE, coin: "TZERO", token: 1204, total: "10", entryNtl: "10" } as const;
  const value = new BigNumber("8");
  const rule = (overrides: Partial<SpotPnlBlankContext>): SpotPnlBlankContext => ({
    ...NO_PNL_BLANKING,
    ...overrides,
  });

  it("entryNtl > 0 且无留空条件：PNL = USDC Value − entryNtl，ROE = PNL / entryNtl × 100", () => {
    const balance = new SpotBalance(priced);

    expect(balance.pnl(value)?.toFixed()).toBe("-2");
    expect(balance.roe(value)?.toFixed()).toBe("-20");
  });

  it("(a) entryNtl == 0：留空", () => {
    const balance = new SpotBalance({ ...priced, entryNtl: "0" });

    expect(balance.pnl(value)).toBeNull();
    expect(balance.roe(value)).toBeNull();
  });

  it("(b) unified / PM 账户 + token 是某 dex 的保证金 token：留空", () => {
    const balance = new SpotBalance(priced);
    const blank = rule({ unifiedBalance: true, dexCollateralTokens: new Set([1204]) });

    expect(balance.pnl(value, blank)).toBeNull();
    expect(balance.roe(value, blank)).toBeNull();
  });

  it("(b) 非 unified 账户：同一 token 仍显示 PNL", () => {
    const balance = new SpotBalance(priced);
    const blank = rule({ unifiedBalance: false, dexCollateralTokens: new Set([1204]) });

    expect(balance.pnl(value, blank)?.toFixed()).toBe("-2");
  });

  it("(b) unified 账户但 token 不是保证金 token：仍显示 PNL", () => {
    const blank = rule({ unifiedBalance: true, dexCollateralTokens: new Set([3168]) });

    expect(new SpotBalance(priced).pnl(value, blank)?.toFixed()).toBe("-2");
  });

  it("(c) PM 账户 + token 在 borrow/lend 列表：留空", () => {
    const balance = new SpotBalance(priced);
    const blank = rule({
      unifiedBalance: true,
      portfolioMargin: true,
      borrowLendTokens: new Set([1204]),
    });

    expect(balance.pnl(value, blank)).toBeNull();
  });

  it("(c) 仅 unified（非 PM）：borrow/lend token 仍显示 PNL", () => {
    const blank = rule({
      unifiedBalance: true,
      portfolioMargin: false,
      borrowLendTokens: new Set([1204]),
    });

    expect(new SpotBalance(priced).pnl(value, blank)?.toFixed()).toBe("-2");
  });

  it("USDC 自身永远留空", () => {
    const usdc = new SpotBalance({ ...BASE, coin: "USDC", token: 0, entryNtl: "5" });

    expect(usdc.pnl(value)).toBeNull();
  });
});
