import { expect, test } from "../fixtures/test";

/**
 * 场景：桌面交易页图表填满行情头下方的顶部交易行。
 * 前置：1904x1067 确定性 ETH 行情，默认 630px chart row。
 * 动作：打开桌面交易页并等待 TradingView 宿主可见。
 * 断言：图表底边贴近账户活动面板顶边，不留下大块空白。
 * 安全/清理：只读行情，不签名、不访问真实网络、不创建订单。
 */
test("桌面图表填满顶部交易行", async ({ page }) => {
  await page.setViewportSize({ width: 1904, height: 1067 });
  await page.goto("/en-US/trade/ETH");

  await expect(page.getByTestId("responsive-trade-layout")).toHaveAttribute(
    "data-layout-mode",
    "desktop",
  );

  const chart = page.getByTestId("trading-view-chart");
  const activity = page.getByTestId("trade-positions-panel");
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect(activity).toBeVisible();

  await expect
    .poll(async () => {
      const chartBox = await chart.boundingBox();
      const activityBox = await activity.boundingBox();
      if (!chartBox || !activityBox) return Number.POSITIVE_INFINITY;
      return activityBox.y - (chartBox.y + chartBox.height);
    })
    .toBeLessThanOrEqual(6);
});
