import { expect, test } from "../fixtures/test";

/**
 * 能力样板：跨主区导航（确定性层）。
 * 证壳级路由 + 各区在 mock 行情下能加载出锚点，不白屏/不崩。定位走 testid（不依赖 i18n 文案）。
 */
test("跨主区导航加载各页锚点", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");
  await expect(page.getByTestId("create-order-panel")).toBeVisible();

  await page.getByTestId("nav-portfolio").click();
  await expect(page).toHaveURL(/\/portfolio/);

  await page.getByTestId("nav-earn").click();
  await expect(page).toHaveURL(/\/earn/);

  await page.getByTestId("nav-trade").click();
  await expect(page).toHaveURL(/\/trade\//);
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
});
