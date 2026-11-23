import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";

import { accountOf, reserveOf } from "../domain/calculators/lendingFixtures.fixture";
import {
  earnRepayActionKind,
  projectEarnActionCandidates,
  resolveEarnActionSession,
  resolveEarnDefaultTokens,
  type EarnActionCandidates,
} from "./earnActionSession";
import { projectEarnTables } from "./earnTables";

const USDC = 0;
const HYPE = 150;
const USDH = 360;
const USDT = 268;
// 协议顺序：USDH、USDT 在 USDC 之前。
const reserves = [
  reserveOf(USDH, "0", "1"),
  reserveOf(USDT, "0", "1"),
  reserveOf(HYPE, "0.65", "40"),
  reserveOf(USDC, "0", "1"),
];
const tokens = [
  { index: USDC, name: "USDC", displayName: "USDC", szDecimals: 8, weiDecimals: 8 },
  { index: HYPE, name: "HYPE", displayName: "HYPE", szDecimals: 2, weiDecimals: 8 },
  { index: USDH, name: "USDH", displayName: "USDH", szDecimals: 2, weiDecimals: 8 },
  { index: USDT, name: "USDT0", displayName: "USDT0", szDecimals: 2, weiDecimals: 8 },
];
const account = accountOf([
  { token: HYPE, supply: "100" },
  { token: USDC, borrow: "20" },
]);

function tablesFor(accountMode: AccountAbstractionMode) {
  return projectEarnTables({
    reserves,
    tokens,
    account,
    accountMode,
    spotBalances: [{ token: USDC, total: new BigNumber(5), available: new BigNumber(5) }],
    manualBorrowEnabled: true,
  });
}

const tokensOf = (options: ReadonlyArray<{ readonly token: number }>) =>
  options.map((option) => option.token);

describe("projectEarnActionCandidates", () => {
  it("非 PM：Supply 扁平化两组并排除 USDH，Repay 列有借款 reserve，PM 卖币候选为空", () => {
    const candidates = projectEarnActionCandidates(tablesFor("default"), "default");
    expect(tokensOf(candidates.supply)).toEqual([USDT, USDC, HYPE]);
    expect(tokensOf(candidates.withdraw)).toEqual([USDH, USDT, HYPE, USDC]);
    expect(tokensOf(candidates.borrow)).toEqual([USDT, USDC]);
    expect(tokensOf(candidates.repay)).toEqual([USDC]);
    expect(candidates.portfolioMarginRepay).toEqual([]);
  });

  it("PM：borrowLend Repay 为空，卖币还款候选 = 有借款（> 0）的 Borrow Table 行", () => {
    const candidates = projectEarnActionCandidates(tablesFor("portfolioMargin"), "portfolioMargin");
    expect(candidates.repay).toEqual([]);
    expect(tokensOf(candidates.portfolioMarginRepay)).toEqual([USDC]);
  });

  it("表格未就绪 ⇒ 全空", () => {
    const candidates = projectEarnActionCandidates(undefined, "portfolioMargin");
    expect(Object.values(candidates).every((options) => options.length === 0)).toBe(true);
  });
});

describe("resolveEarnDefaultTokens", () => {
  it("Supply 默认 USDC（不论协议序），Borrow 默认协议序首个 Quote Reserve", () => {
    const candidates = projectEarnActionCandidates(tablesFor("default"), "default");
    expect(resolveEarnDefaultTokens(candidates)).toEqual({ supply: USDC, borrow: USDT });
  });

  it("无 USDC 时 Supply 回落首个候选", () => {
    const candidates = projectEarnActionCandidates(tablesFor("default"), "default");
    const withoutUsdc: EarnActionCandidates = {
      ...candidates,
      supply: candidates.supply.filter((option) => option.asset !== "USDC"),
    };
    expect(resolveEarnDefaultTokens(withoutUsdc).supply).toBe(USDT);
  });

  it("无候选 ⇒ undefined", () => {
    expect(resolveEarnDefaultTokens(projectEarnActionCandidates(undefined, undefined))).toEqual({
      supply: undefined,
      borrow: undefined,
    });
  });
});

describe("earnRepayActionKind", () => {
  it("PM 走卖币还款，其余（含未知）走 borrowLend", () => {
    expect(earnRepayActionKind("portfolioMargin")).toBe("portfolioMarginRepay");
    expect(earnRepayActionKind("default")).toBe("repay");
    expect(earnRepayActionKind("unifiedAccount")).toBe("repay");
    expect(earnRepayActionKind(undefined)).toBe("repay");
  });
});

describe("resolveEarnActionSession", () => {
  const candidates = projectEarnActionCandidates(tablesFor("default"), "default");
  const selection = { kind: "supply", token: USDC, address: "0xa" } as const;

  it("同地址且 token 仍在候选里 ⇒ 原样保留", () => {
    expect(resolveEarnActionSession(selection, { address: "0xa", candidates })).toBe(selection);
  });

  it("地址切换（含登出）⇒ 失效", () => {
    expect(resolveEarnActionSession(selection, { address: "0xb", candidates })).toBeUndefined();
    expect(resolveEarnActionSession(selection, { address: undefined, candidates })).toBeUndefined();
  });

  it("token 不在该动作候选里 ⇒ 失效", () => {
    expect(
      resolveEarnActionSession(
        { kind: "repay", token: HYPE, address: "0xa" },
        {
          address: "0xa",
          candidates,
        },
      ),
    ).toBeUndefined();
  });

  it("无会话 ⇒ undefined", () => {
    expect(resolveEarnActionSession(undefined, { address: "0xa", candidates })).toBeUndefined();
  });
});
