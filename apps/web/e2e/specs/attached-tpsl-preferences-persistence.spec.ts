/**
 * 场景：下单区 attached TP/SL 展开状态与 Gain/Loss 共用单位跨 reload/路由返回持久化。
 * 前置：确定性 fixture 已进入 TradingReady，trade-settings 使用浏览器 origin-local storage。
 * 动作：启用 TP/SL、从 Loss 切到 $、填写各类订单草稿，reload 后再触发 Reduce Only 互斥并返回交易路由。
 * 断言：保留 enabled/shared unit 与下单类型/TIF/Size 单位/Reduce Only；金融输入与 side 仍瞬态。
 * 安全/清理：仅操作表单与 localStorage，不提交订单；HL 读请求由密闭网 mock 接管。
 */
import type { Page } from "@playwright/test";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

async function pickBasis(page: Page, testid: "basis-size" | "basis-value"): Promise<void> {
  await page.getByTestId("basis-select").click();
  await page.getByTestId(testid).click();
}

test("attached TP/SL 偏好跨 reload/路由返回保留且不持久化订单草稿", async ({ page }) => {
  // 多次 reload + 路由往返，vite dev 下超出默认 30s。
  test.setTimeout(120_000);
  await page.goto("/en-US/trade/BTC");

  const tpslCheckbox = page.getByTestId("tpsl-checkbox");
  await expect(tpslCheckbox).not.toBeChecked();
  await expect(page.getByTestId("tp-trigger-input")).toHaveCount(0);

  await tpslCheckbox.click();
  await expect(page.getByTestId("tp-gain-unit")).toContainText("%");
  await expect(page.getByTestId("sl-loss-unit")).toContainText("%");

  await page.getByTestId("sl-loss-unit").click();
  await page.getByTestId("tpsl-unit-usd").click();
  await expect(page.getByTestId("tp-gain-unit")).toContainText("$");
  await expect(page.getByTestId("sl-loss-unit")).toContainText("$");

  await page.getByTestId("price-input").fill("50000");
  await page.getByTestId("size-input").fill("0.001");
  await page.getByTestId("tp-trigger-input").fill("60000");
  await page.getByTestId("sl-trigger-input").fill("40000");
  await pickBasis(page, "basis-value");
  await page.getByTestId("size-input").fill("50");
  // TIF 是单值下拉（uikit Select），先展开再点档位
  await page.getByTestId("tif-select").click();
  await page.getByTestId("tif-ioc").click();
  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();
  await page.getByTestId("order-side-selector").locator('[data-side="sell"]').click();

  await page.reload();

  await expect(tpslCheckbox).toBeChecked();
  await expect(page.getByTestId("tp-gain-unit")).toContainText("$");
  await expect(page.getByTestId("sl-loss-unit")).toContainText("$");
  await expect(page.getByTestId("tp-trigger-input")).toHaveValue("");
  await expect(page.getByTestId("sl-trigger-input")).toHaveValue("");
  await expect(page.getByTestId("tp-gain-input")).toHaveValue("");
  await expect(page.getByTestId("sl-loss-input")).toHaveValue("");
  await expect(page.getByTestId("size-input")).toHaveValue("");
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market)).toHaveAttribute(
    "data-state",
    "active",
  );
  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.limit).click();
  // 限价默认值由当前 mid 重新生成；这里只守用户填写的 50000 没有被持久化。
  await expect(page.getByTestId("price-input")).toHaveValue(/^\d/);
  await expect(page.getByTestId("price-input")).not.toHaveValue("50000");
  await expect(page.getByTestId("tif-select")).toHaveText("IOC");
  await expect(page.getByTestId("submit-order")).toHaveAttribute("data-side", "buy");
  // margin 口径只活在会话草稿、不进持久化偏好（同 mobile）：reload 后触发器不会停在 Margin
  await expect(page.getByTestId("basis-select")).not.toHaveText(/Margin/);

  await pickBasis(page, "basis-value");
  await expect(page.getByTestId("size-input")).toHaveValue("");

  await page.getByTestId("reduce-only-checkbox").click();
  await expect(tpslCheckbox).not.toBeChecked();
  await page.reload();
  await expect(tpslCheckbox).not.toBeChecked();
  await expect(page.getByTestId("reduce-only-checkbox")).toBeChecked();

  await tpslCheckbox.click();
  await expect(page.getByTestId("tp-gain-unit")).toContainText("$");
  await page.getByTestId("nav-portfolio").click();
  await expect(page).toHaveURL(/\/portfolio/);
  await page.reload();
  await page.getByTestId("nav-trade").click();
  await expect(page).toHaveURL(/\/trade\//);
  await expect(page.getByTestId("tpsl-checkbox")).toBeChecked();
  await expect(page.getByTestId("reduce-only-checkbox")).not.toBeChecked();
  await expect(page.getByTestId("tp-gain-unit")).toContainText("$");

  const persistedState = await page.evaluate(() => {
    const payload = JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}") as {
      state?: Record<string, unknown>;
    };
    return payload.state ?? {};
  });
  expect(persistedState).toMatchObject({
    attachedTpslEnabled: true,
    attachedTpslAmountUnit: "$",
    orderType: "limit",
    orderSizeUnit: "quote",
    tif: "Ioc",
    reduceOnly: false,
  });
  expect(persistedState).not.toHaveProperty("tpTriggerPrice");
  expect(persistedState).not.toHaveProperty("slTriggerPrice");
  expect(persistedState).not.toHaveProperty("tpGain");
  expect(persistedState).not.toHaveProperty("slLoss");
  expect(persistedState).not.toHaveProperty("sizeInput");
  expect(persistedState).not.toHaveProperty("valueInput");
  expect(persistedState).not.toHaveProperty("marginInput");
  expect(persistedState).not.toHaveProperty("side");
  expect(persistedState).not.toHaveProperty("orderBasis");
  expect(persistedState).not.toHaveProperty("market");
  expect(persistedState).not.toHaveProperty("coin");
  expect(persistedState).not.toHaveProperty("leverage");
});
