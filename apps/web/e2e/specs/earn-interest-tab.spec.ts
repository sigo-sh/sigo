import { expect, test } from "../fixtures/test";

/**
 * 场景：Earn Interest tab 与 Portfolio Interest tab 消费同一 lending Earn Interest 读模型（SIGLA-1001）。
 * 前置：确定性 TradingReady 基线；`userBorrowLendInterest` 由网络边界 mock（续页请求回同一批行 ⇒ 去重停页）。
 * 动作：Earn 页切 Interest tab、导出 CSV；再进 Portfolio Interest tab。
 * 断言：新→旧、Paid = −borrow、0 显示 --；CSV 文件名 borrow_lend_interest.csv；Portfolio 同源同值。
 * 安全/清理：全动态网络 mock；没有任何写操作。
 */
const T1 = Date.UTC(2026, 9, 5, 2, 0, 0);
const T2 = Date.UTC(2026, 9, 5, 3, 0, 0);

test.use({
  hlMock: {
    info: {
      userBorrowLendInterest: [
        { time: T1, token: "USDC", borrow: "0.00000634", supply: "0.0" },
        { time: T2, token: "USDC", borrow: "0.0", supply: "0.00001327" },
      ],
    },
  },
});

test("Earn Interest tab 展示利息历史并导出 CSV，Portfolio Interest 同源", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/en-US/earn?tab=lend");
  await page.getByRole("tab", { name: "Interest" }).click();

  const panel = page.getByTestId("earn-interest");
  const rows = panel.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator("td").nth(2)).toHaveText("--");
  await expect(rows.nth(0).locator("td").nth(3)).toHaveText("0.00001327");
  await expect(rows.nth(1).locator("td").nth(2)).toHaveText("-0.00000634");

  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toBe("borrow_lend_interest.csv");

  await page.goto("/en-US/portfolio?tab=interest");
  await expect(page.getByTestId("tab-interest")).toHaveAttribute("data-state", "active");
  await expect(page.getByRole("cell", { name: "-0.00000634", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "0.00001327", exact: true })).toBeVisible();
});
