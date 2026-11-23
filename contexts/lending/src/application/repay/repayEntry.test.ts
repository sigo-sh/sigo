import { accountOf } from "../../domain/calculators/lendingFixtures.fixture";
import { resolveLendingRepayEntry } from "./repayEntry";

const USDC = 0;
const SETTLED = { isLoading: false, isFetching: false, isError: false, isRefreshBlocked: false };
const indebted = accountOf([{ token: USDC, borrow: "10.5" }]);

describe("resolveLendingRepayEntry", () => {
  it.each(["default", "disabled", "unifiedAccount"] as const)(
    "%s：有债 ⇒ 走 borrowLend repay",
    (accountMode) => {
      const entry = resolveLendingRepayEntry({
        accountMode,
        account: indebted,
        token: USDC,
        decimals: 8,
        ...SETTLED,
      });
      expect(entry.kind).toBe("eligible");
      expect(entry.kind === "eligible" && entry.route).toBe("borrowLend");
      expect(entry.verifiedDebt?.toFixed()).toBe("10.5");
    },
  );

  it("portfolioMargin：有债 ⇒ 可用但路由是卖币还款", () => {
    const entry = resolveLendingRepayEntry({
      accountMode: "portfolioMargin",
      account: indebted,
      token: USDC,
      decimals: 8,
      ...SETTLED,
    });
    expect(entry.kind === "eligible" && entry.route).toBe("portfolioMarginSell");
  });

  it("已确认零债务 ⇒ noBorrows，verifiedDebt 仍是 0 而非 unknown", () => {
    const entry = resolveLendingRepayEntry({
      accountMode: "default",
      account: accountOf([]),
      token: USDC,
      decimals: 8,
      ...SETTLED,
    });
    expect(entry).toMatchObject({ kind: "ineligible", reason: "noBorrows" });
    expect(entry.verifiedDebt?.toFixed()).toBe("0");
  });

  it.each([
    ["加载中", { isLoading: true }, undefined],
    ["读失败", { isError: true }, undefined],
    ["回读被挡", { isRefreshBlocked: true }, undefined],
    ["背景刷新（展示仍可信）", { isFetching: true }, "10.5"],
  ])("%s ⇒ notReady", (_label, status, verifiedDebt) => {
    const entry = resolveLendingRepayEntry({
      accountMode: "default",
      account: indebted,
      token: USDC,
      decimals: 8,
      ...SETTLED,
      ...status,
    });
    expect(entry).toMatchObject({ kind: "ineligible", reason: "notReady" });
    expect(entry.verifiedDebt?.toFixed()).toBe(verifiedDebt);
  });

  it("账户模式未知或 token 精度未知 ⇒ notReady", () => {
    for (const input of [
      { accountMode: undefined, decimals: 8 },
      { accountMode: "default" as const, decimals: null },
    ]) {
      expect(
        resolveLendingRepayEntry({ ...input, account: indebted, token: USDC, ...SETTLED }),
      ).toMatchObject({ kind: "ineligible", reason: "notReady" });
    }
  });
});
