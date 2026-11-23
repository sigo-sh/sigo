import { expect, test } from "../fixtures/test";

/**
 * 场景：用户在交易设置切换下单入口模式。
 * 前置：确定性 fixture 已进入 TradingReady，持久化 store 初始缺省为 HL 单按钮模式。
 * 动作：切到双按钮、刷新页面，再重置「设置」tab。
 * 断言：模式跨刷新保留；重置后恢复单按钮默认值。
 * 安全/清理：仅改浏览器 localStorage，不发真实订单。
 */
test("下单入口模式：默认单按钮，双按钮偏好可持久化并可重置", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");

  await expect(page.getByTestId("order-side-selector")).toBeVisible();
  await expect(page.getByTestId("submit-order")).toHaveAttribute("data-side", "buy");

  await page.getByTestId("trade-settings-trigger").click();
  await page.getByTestId("trade-settings-tab-feature").click();
  await page.getByTestId("order-entry-mode-dual-submit").click();
  await page.keyboard.press("Escape");

  await expect(page.getByTestId("submit-buy")).toBeVisible();
  await expect(page.getByTestId("submit-sell")).toBeVisible();
  await expect(page.getByTestId("submit-order")).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("submit-buy")).toBeVisible();
  await expect(page.getByTestId("submit-sell")).toBeVisible();

  await page.getByTestId("trade-settings-trigger").click();
  await page.getByTestId("trade-settings-tab-feature").click();
  await page.getByTestId("trade-settings-reset").click();
  await page.keyboard.press("Escape");

  await expect(page.getByTestId("order-side-selector")).toBeVisible();
  await expect(page.getByTestId("submit-order")).toHaveAttribute("data-side", "buy");
  await expect(page.getByTestId("submit-buy")).toHaveCount(0);
});
