import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

/**
 * 场景：双按钮模式直接提交卖单。
 * 前置：确定性 fixture 已进入 TradingReady，用户在设置中选择双按钮。
 * 动作：填写 BTC 市价单并点击 Sell / Short，完成二次确认。
 * 断言：空仓买 / 卖净仓预览分别为 Long / Short；唯一 `/exchange` order 的 `b=false`，
 * 方向未被草稿默认 buy 污染（SIGLA-600）。
 * 安全/清理：HL 写请求由密闭网 mock 接管，无真实订单。
 */
test("双按钮模式：Sell / Short 直接提交的 /exchange 方向为卖", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId("trade-settings-trigger").click();
  await page.getByTestId("trade-settings-tab-feature").click();
  await page.getByTestId("order-entry-mode-dual-submit").click();
  await page.keyboard.press("Escape");

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();
  await page.getByTestId("size-input").fill("0.001");

  await expect(page.getByTestId("order-net-position-buy")).toHaveText("0.00100 BTC Long");
  await expect(page.getByTestId("order-net-position-sell")).toHaveText("0.00100 BTC Short");
  await expect(page.getByTestId("order-net-position-buy")).toHaveClass(/text-long/);
  await expect(page.getByTestId("order-net-position-sell")).toHaveClass(/text-short/);

  const orderRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    try {
      return (request.postDataJSON() as { action?: { type?: string } }).action?.type === "order";
    } catch {
      return false;
    }
  });

  const submitSell = page.getByTestId("submit-sell");
  await expect(submitSell).toBeEnabled();
  await submitSell.click();
  await page.getByTestId("confirm-submit").click();

  const body = (await orderRequest).postDataJSON() as {
    action: { orders: Array<{ b: boolean }> };
  };
  expect(body.action.orders).toHaveLength(1);
  expect(body.action.orders[0]?.b, "b=false 表示卖/做空").toBe(false);
});
