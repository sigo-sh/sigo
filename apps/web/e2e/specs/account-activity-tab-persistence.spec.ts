import { expect, test } from "../fixtures/test";

/**
 * 场景：spot/perp 交易页共享统一账户 Tab，并在切面与刷新后保持选中。
 * 前置：确定性基线打开 PURR/USDC spot 交易页。
 * 动作：选择 Positions，切到 BTC perp；再选择 Funding History，切回 spot 并刷新。
 * 断言：两种 surface 都有 Positions / Funding History / TWAP，且两次偏好均不回退。
 * 安全/清理：只读场景使用密闭网 mock，仅写浏览器 localStorage，无真实交易或外部写入。
 */
test("spot/perp 共享账户活动 Tab 并跨切面刷新保持选择", async ({ page }) => {
  await page.goto("/en-US/trade/PURR/USDC");

  await expect(page.getByRole("tab", { name: /^Positions/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Funding History" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^TWAP/ })).toBeVisible();

  const positionsTab = page.getByTestId("tab-positions");
  await positionsTab.click();
  await expect(positionsTab).toHaveAttribute("aria-selected", "true");

  await page.goto("/en-US/trade/BTC");
  await expect(page.getByTestId("tab-positions")).toHaveAttribute("aria-selected", "true");

  await page.getByRole("tab", { name: "Funding History" }).click();
  await expect(page.getByRole("tab", { name: "Funding History" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await page.goto("/en-US/trade/PURR/USDC");
  await expect(page.getByRole("tab", { name: "Funding History" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.reload();
  await expect(page.getByRole("tab", { name: "Funding History" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
