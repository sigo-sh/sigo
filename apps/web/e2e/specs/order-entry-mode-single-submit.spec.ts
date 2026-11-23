import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

/**
 * 场景：默认单按钮模式选择卖出方向后提交。
 * 前置：确定性 fixture 已进入 TradingReady，下单入口保持默认单按钮模式。
 * 动作：选择 Sell / Short，填写 BTC 市价单并完成二次确认。
 * 断言：统一按钮跟随所选方向，唯一 `/exchange` order 的 `b=false`。
 * 安全/清理：HL 写请求由密闭网 mock 接管，无真实订单。
 */
test("单按钮模式：选择 Sell / Short 后统一提交的 /exchange 方向为卖", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId("order-side-selector").locator('[data-side="sell"]').click();
  await expect(page.getByTestId("submit-order")).toHaveAttribute("data-side", "sell");

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();
  await page.getByTestId("size-input").fill("0.001");

  const orderRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    try {
      return (request.postDataJSON() as { action?: { type?: string } }).action?.type === "order";
    } catch {
      return false;
    }
  });

  const submitOrder = page.getByTestId("submit-order");
  await expect(submitOrder).toBeEnabled();
  await submitOrder.click();
  await page.getByTestId("confirm-submit").click();

  const body = (await orderRequest).postDataJSON() as {
    action: { orders: Array<{ b: boolean }> };
  };
  expect(body.action.orders).toHaveLength(1);
  expect(body.action.orders[0]?.b, "b=false 表示卖/做空").toBe(false);
});
