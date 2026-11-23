import type { Request } from "@playwright/test";

import { SPOT_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

/**
 * 场景：PURR/USDC Spot Scale 关键写路径。
 * 前置：确定性 fixture 已进入 TradingReady，USDC 余额足够，当前无挂单。
 * 动作：进入 Scale，填写总量/区间/child 数，打开确认弹窗并确认一次。
 * 断言：确认前零请求；确认后恰好一次 `/exchange`，其中三条 spot limit child 的
 * asset/方向/价格/数量/TIF/cloid 正确，并展示成功反馈。
 * 安全/清理：`/exchange` 由密闭网 mock 接管，无真实订单，无需清理。
 */
test("Spot Scale：一次 bulk placement 携三条稳定 children + 成功反馈", async ({ page }) => {
  await page.goto("/en-US/trade/PURR/USDC");

  const form = page.getByTestId("spot-order-form");
  await expect(form).toBeVisible();
  await form.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro).click();
  await page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.scale).click();
  await expect(form.getByTestId("spot-scale-start-input")).toBeVisible();

  await form.getByTestId("spot-size-input").fill("15");
  await form.getByTestId("spot-scale-start-input").fill("4");
  await form.getByTestId("spot-scale-end-input").fill("3.8");
  await form.getByTestId("spot-scale-orders-input").fill("3");
  await form.getByTestId("spot-scale-skew-input").fill("2");

  const summary = form.getByTestId("spot-scale-summary");
  await expect(summary).toContainText("3 PURR @ 4.0000 USDC");
  await expect(summary).toContainText("6 PURR @ 3.8000 USDC");
  await expect(summary).toContainText("54.30 USDC");
  await expect(form.getByTestId(/^spot-scale-child-/)).toHaveCount(0);
  await expect(summary).not.toContainText("×");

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

  await form.getByRole("button", { name: "Place Order", exact: true }).click();
  const dialog = page.getByTestId("spot-order-confirm-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("spot-order-confirm-tags")).toContainText("Scale");
  await expect(dialog).toContainText("Number of Orders3");
  await expect(dialog).toContainText("Start Price4.0000USDC");
  await expect(dialog).toContainText("End Price3.8000USDC");
  await expect.poll(() => orderRequests.length).toBe(0);

  await page.getByTestId("confirm-submit").click();
  await expect.poll(() => orderRequests.length).toBe(1);

  const body = orderRequests[0]!.postDataJSON() as {
    action: {
      grouping: string;
      orders: Array<{
        a: number;
        b: boolean;
        c: string;
        p: string;
        r: boolean;
        s: string;
        t: { limit: { tif: string } };
      }>;
    };
  };
  expect(body.action.grouping).toBe("na");
  expect(body.action.orders).toHaveLength(3);
  expect(body.action.orders.map(({ a }) => a)).toEqual([10_000, 10_000, 10_000]);
  expect(body.action.orders.map(({ b }) => b)).toEqual([true, true, true]);
  expect(body.action.orders.map(({ p }) => p)).toEqual(["4", "3.9", "3.8"]);
  expect(body.action.orders.map(({ s }) => s)).toEqual(["3", "5", "6"]);
  expect(body.action.orders.map(({ r }) => r)).toEqual([false, false, false]);
  expect(body.action.orders.map(({ t }) => t.limit.tif)).toEqual(["Gtc", "Gtc", "Gtc"]);
  const cloids = body.action.orders.map(({ c }) => c);
  expect(new Set(cloids).size).toBe(3);
  expect(cloids.every((cloid) => /^0x[0-9a-f]{32}$/i.test(cloid))).toBe(true);

  await expectSuccessToast(page);
  await expect.poll(() => orderRequests.length).toBe(1);
});
