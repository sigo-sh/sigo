import { expect, test } from "../fixtures/test";

/**
 * SIGLA-1028：紧凑布局（perp ≤1000px / 其他 <768px）下交易设置齿轮仍常驻顶栏。
 *
 * 场景：窄屏用户在交易页改交易偏好。
 * 前置：确定性 fixture 已进入 TradingReady，持久化 store 初始为缺省值。
 * 动作：按视口宽度打开齿轮 → 切下单入口模式 → 刷新 → 重开抽屉。
 * 断言：齿轮可见、抽屉可开、偏好跨刷新保留；非交易页任何宽度都不出齿轮。
 * 安全/清理：仅改浏览器 localStorage，不发真实订单。
 */

for (const width of [740, 375]) {
  test(`${width}px perp：齿轮可见 → 改设置 → 刷新后仍在`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/trade/BTC");

    const trigger = page.getByTestId("trade-settings-trigger");
    await expect(trigger).toBeVisible();
    await trigger.click();
    await page.getByTestId("trade-settings-tab-feature").click();
    const dualSubmit = page.getByTestId("order-entry-mode-dual-submit");
    await dualSubmit.click();
    await expect(dualSubmit).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    await page.reload();
    await expect(trigger).toBeVisible();
    await trigger.click();
    await page.getByTestId("trade-settings-tab-feature").click();
    await expect(dualSubmit).toHaveAttribute("aria-checked", "true");
  });
}

for (const width of [1000, 1280]) {
  test(`${width}px perp：齿轮可见且能打开抽屉`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/trade/BTC");

    await page.getByTestId("trade-settings-trigger").click();
    await expect(page.getByTestId("trade-settings-tab-feature")).toBeVisible();
  });
}

for (const width of [740, 375]) {
  test(`${width}px spot：齿轮可见`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/trade/PURR/USDC");

    await expect(
      page.getByTestId("sidebar-drawer-bar").getByTestId("trade-settings-trigger"),
    ).toBeVisible();
  });
}

for (const width of [375, 1280]) {
  test(`${width}px 非交易页不显示齿轮`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/portfolio");

    await expect(
      page.locator('[data-testid="app-sidebar"], [data-testid="sidebar-drawer-bar"]'),
    ).toBeVisible();
    await expect(page.getByTestId("trade-settings-trigger")).toHaveCount(0);
  });
}
