import { expect, test } from "../fixtures/test";

/**
 * 场景：已下架 MATIC 的图表区留空，既有下架交易门仍生效。
 * 前置：录制的主 DEX metadata 标记 MATIC isDelisted，确定性已登录账户。
 * 动作：直达 MATIC 交易页，再切 Funding 页签。
 * 断言：固定图表槽留空，无 TradingView iframe/candle 订阅，资金费图与下单入口不挂载。
 * 安全/清理：密闭网 mock，只读页面，无签名订单，无需清理。
 */
test.use({ hlMock: { info: { candleSnapshot: [] } } });

test("下架 MATIC 图表留空且不订阅 candle", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/MATIC");
  await expect(page.getByTestId("delisted-market-banner")).toBeVisible();
  await expect(page.getByTestId("market-display-name")).toHaveText("MATIC-USDC");

  const chartPane = page.locator("[data-chart-pane]");
  await expect(chartPane).toBeVisible();
  await expect(chartPane.locator(":scope > *")).toHaveCount(0);
  await expect(page.getByTestId("trading-view-chart")).toHaveCount(0);
  await expect(chartPane.locator("iframe")).toHaveCount(0);
  await expect(page.getByTestId("create-order-panel")).toHaveCount(0);
  await expect(page.getByTestId("quick-order-floating-window")).toHaveCount(0);
  expect(hlMockHandle.wsSubscriberCount("candle")).toBe(0);

  await page.getByTestId("chart-funding-tab").click();
  await expect(page.getByTestId("funding-chart-panel")).toHaveCount(0);
  expect(hlMockHandle.wsSubscriberCount("candle")).toBe(0);
});
