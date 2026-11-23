import { expect, test } from "../fixtures/test";

test.use({ hlMock: { info: { extraAgents: [] } } });

test("NeedsEnableTrading 时图表快捷交易手势只打开单例说明窗", async ({ page }) => {
  let orderRequests = 0;
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    try {
      const body = request.postDataJSON() as { action?: { type?: string } };
      if (body.action?.type === "order") orderRequests += 1;
    } catch {
      // 非 JSON 写请求不属于订单 mutation。
    }
  });

  await page.goto("/en-US/trade/BTC");
  const chartBuy = page.getByRole("button", { name: /Market Buy/ }).first();
  await expect(chartBuy).toBeVisible();

  await chartBuy.click();

  await expect(page.getByTestId("enable-trading-explainer")).toHaveCount(1);
  await expect(page.getByTestId("quick-order-dialog")).toHaveCount(0);
  await expect(page.getByTestId("order-confirm-dialog")).toHaveCount(0);
  expect(orderRequests).toBe(0);
});
