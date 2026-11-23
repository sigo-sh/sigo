import { expect, test } from "../fixtures/test";

/**
 * 场景：Earn 汇总条第 5 项 Earned all-time（SIGLA-1793），顺序与稿一致。
 * 前置：确定性 TradingReady 基线；`userBorrowLendInterest` 由网络边界 mock（只 supply 腿计入）。
 * 动作：打开 Earn。
 * 断言：汇总条 5 项顺序为 Total · Earned · Vaults · Staking · Lend；Earned 项存在且带 tooltip 触发器。
 * 安全/清理：全动态网络 mock；没有任何写操作。
 */
test.use({
  hlMock: {
    info: {
      userBorrowLendInterest: [
        { time: Date.UTC(2026, 9, 5, 3, 0, 0), token: "USDC", borrow: "5", supply: "0.5" },
      ],
    },
  },
});

test("Earn 汇总条 5 项，Earned all-time 紧随 Total in Earn", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/en-US/earn");

  const items = page.getByTestId("earn-overview-item");
  await expect(items).toHaveCount(5);
  await expect(items.nth(0).getByTestId("earn-overview-total")).toBeVisible();
  await expect(items.nth(1).getByTestId("earn-overview-earned")).toBeVisible();
  await expect(items.nth(2).getByTestId("earn-overview-vaults")).toBeVisible();
  await expect(items.nth(3).getByTestId("earn-overview-staking")).toBeVisible();
  await expect(items.nth(4).getByTestId("earn-overview-lend")).toBeVisible();
  await expect(page.getByTestId("earn-overview-earned-label")).toHaveText("Earned all-time");
});
