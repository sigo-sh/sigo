import { expect, test } from "../fixtures/test";
import { expectIframePointerHit, waitFloatingChartMounted } from "../quickOrderFloatingWindow";

/**
 * 背景：SIGLA-1207 浮窗压住 TradingView iframe 内的周期与其他弹层。
 * 场景：TV 弹层展开时浮窗让路，关闭后恢复。
 * 前置：1920×1170、确定性 HL baseline、真实 v27 vendor、默认浮窗开启。
 * 动作：打开周期菜单逐项验命中，实际选择 3m / 5m，再打开图表类型和指标弹窗。
 * 断言：所有周期项与抽查弹层命中 iframe；实际周期改变；每次关闭后浮窗恢复可见。
 * 安全/清理：只读确定性网络场景，不发真实订单；浏览器 context 自动清理。
 */
test("TradingView 弹层让路且 3m / 5m 实际可选择", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/trade/ETH");
  const iframe = await waitFloatingChartMounted(page);
  const frame = iframe.contentFrame();
  const floating = page.getByTestId("quick-order-floating-window");

  for (const interval of ["3", "5"]) {
    await frame.locator('#header-toolbar-intervals button:not([role="radio"])').click();
    await expect(floating).toBeHidden();
    const menu = frame.locator('[data-name="popup-menu-container"]');
    await expect(menu).toBeVisible();
    const items = menu.locator('[data-role="menuitem"][data-value]:visible');
    await expect(items).toHaveCount(14);
    for (const item of await items.all()) {
      await expectIframePointerHit(page, item);
    }
    await menu.locator(`[data-value="${interval}"]`).click();
    await expect(frame.locator('[data-name="legend-source-interval"]')).toHaveText(interval);
    await expect(floating).toBeVisible();
  }

  await frame.locator("#header-toolbar-chart-styles button").click();
  await expect(floating).toBeHidden();
  await expectIframePointerHit(
    page,
    frame.locator('[data-name="popup-menu-container"] [data-value="candle"]'),
  );
  await frame.locator('[data-name="popup-menu-container"] [data-value="candle"]').click();
  await expect(floating).toBeVisible();

  await frame.locator('[data-name="open-indicators-dialog"]:visible').first().click();
  await expect(floating).toBeHidden();
  await expectIframePointerHit(page, frame.locator('[data-name="indicators-dialog"]'));
  await frame.locator('[data-name="indicators-dialog"] [data-name="close"]').click();
  await expect(floating).toBeVisible();
});
