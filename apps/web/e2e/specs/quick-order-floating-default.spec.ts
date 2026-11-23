import { expect, test } from "../fixtures/test";
import {
  expectBoundingBox,
  expectToolbarPointerHits,
  waitFloatingChartMounted,
} from "../quickOrderFloatingWindow";

/**
 * 场景：Floating Quick Order 默认位置在桌面 viewport resize 前后均避让 TradingView 顶栏。
 * 前置：1920×1170 桌面视口、确定性 HL baseline、默认交易设置。
 * 动作：打开 ETH 交易页，再把 viewport 缩到 1440×900。
 * 断言：全部顶栏控件中心 pointer hit 落到 iframe，且浮窗始终在 viewport 内。
 * 安全/清理：只读确定性场景，不发真实订单或外部写请求。
 */
test("默认浮窗在 desktop resize 前后不截获图表顶栏 pointer hit", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/trade/ETH");

  const iframe = await waitFloatingChartMounted(page);
  await expectToolbarPointerHits(page, iframe);

  await page.setViewportSize({ width: 1440, height: 900 });
  const floatingBox = await page.getByTestId("quick-order-floating-window").boundingBox();
  expectBoundingBox(floatingBox);
  expect(floatingBox.x).toBeGreaterThanOrEqual(0);
  expect(floatingBox.y).toBeGreaterThanOrEqual(0);
  expect(floatingBox.x + floatingBox.width).toBeLessThanOrEqual(1440);
  expect(floatingBox.y + floatingBox.height).toBeLessThanOrEqual(900);
  await expectToolbarPointerHits(page, iframe);
});
