import type { Request } from "@playwright/test";

import { SPOT_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

/**
 * 场景：PURR/USDC Spot 限价买单关键旅程。
 * 前置：确定性 fixture 已进入 TradingReady，PURR/USDC 的 spot universe index 为 0。
 * 动作：输入价格和数量，选择 IOC，先打开确认弹窗，再最终确认。
 * 断言：确认前没有 `/exchange`；确认后恰好一次，且携带 asset=10000、买入方向、输入价量、
 * 非 reduce-only 与用户选择的 IOC。
 * 安全/清理：`/exchange` 由密闭网 mock 接管，无真实订单，无需清理。
 */
test("Spot 限价买单：/exchange 携现货 asset、价格、数量与所选 IOC + 成功反馈", async ({ page }) => {
  await page.goto("/en-US/trade/PURR/USDC");

  const form = page.getByTestId("spot-order-form");
  await expect(form).toBeVisible();
  await form.getByTestId(SPOT_ORDER_TYPE_TEST_ID.limit).click();
  await form.getByTestId("spot-price-input").fill("4.5");
  await form.getByTestId("spot-size-input").fill("3");
  await form.getByTestId("spot-limit-tif").click();
  await page.getByTestId("tif-ioc").click();
  await expect(form.getByTestId("spot-limit-tif")).toHaveText("IOC");

  const submit = form.getByTestId("submit-order");
  await expect(submit).toBeEnabled();

  const orderRequests: Request[] = [];
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    try {
      if ((request.postDataJSON() as { action?: { type?: string } }).action?.type === "order") {
        orderRequests.push(request);
      }
    } catch {
      return;
    }
  });

  await submit.click();
  await expect(page.getByTestId("spot-order-confirm-dialog")).toBeVisible();
  await expect.poll(() => orderRequests.length).toBe(0);

  await page.getByTestId("confirm-submit").click();
  await expect.poll(() => orderRequests.length).toBe(1);

  const body = orderRequests[0]!.postDataJSON() as {
    action: {
      orders: Array<{
        a: number;
        b: boolean;
        p: string;
        r: boolean;
        s: string;
        t: { limit?: { tif?: string } };
      }>;
    };
  };
  const order = body.action.orders[0];
  expect(order).toBeDefined();
  expect(order?.a, "PURR/USDC 的 spot asset").toBe(10_000);
  expect(order?.b, "b=true 表示买入").toBe(true);
  expect(order?.p, "限价保持输入值").toBe("4.5");
  expect(order?.s, "数量保持输入值").toBe("3");
  expect(order?.r, "现货买单非 reduce-only").toBe(false);
  expect(order?.t.limit?.tif, "限价单使用用户选择的 IOC").toBe("Ioc");

  await expectSuccessToast(page);
  await expect.poll(() => orderRequests.length).toBe(1);
});
