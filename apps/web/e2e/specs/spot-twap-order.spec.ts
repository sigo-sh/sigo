import type { Request } from "@playwright/test";

import { SPOT_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

/**
 * 场景：PURR/USDC Spot TWAP 关键写路径（Pro ▸ TWAP → 确认 → `twapOrder`）。
 * 前置：确定性 fixture 已进入 TradingReady，USDC 余额足够。
 * 动作：切到 TWAP，填总量与 5 分钟时长，打开确认弹窗并确认一次。
 * 断言：确认前零请求；确认后恰好一次 `/exchange`，action 为 `twapOrder` 且带 spot asset id
 *      （10000+index）、`m=5`、`r=false`；调度摘要（与 perps 同一个三行 footer）与确认弹窗印同一
 *      Runtime；展示成功反馈。
 * 安全/清理：`/exchange` 由密闭网 mock 接管，无真实 TWAP，无需清理。
 */
test("Spot TWAP：单次确认发出一条 twapOrder，带 spot asset identity 与调度摘要", async ({
  page,
}) => {
  await page.goto("/en-US/trade/PURR/USDC");

  const form = page.getByTestId("spot-order-form");
  await expect(form).toBeVisible();
  await form.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro).click();
  await page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.twap).click();
  await expect(form.getByTestId("spot-twap-fields")).toBeVisible();

  await form.getByTestId("spot-size-input").fill("40");
  // 与 perps 同一个 Running Time 组件：分钟格默认 30，改成 5。
  await expect(form.getByTestId("twap-minutes-input")).toHaveValue("30");
  await form.getByTestId("twap-minutes-input").fill("5");

  await expect(page.getByTestId("twap-runtime")).toHaveText("5 minutes");

  const twapRequests: Request[] = [];
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    try {
      if ((request.postDataJSON() as { action?: { type?: string } }).action?.type === "twapOrder") {
        twapRequests.push(request);
      }
    } catch {
      return;
    }
  });

  await form.getByRole("button", { name: "Place Order", exact: true }).click();
  const dialog = page.getByTestId("spot-order-confirm-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("TWAP");
  // Runtime 用全称复数（SIGLA-1136）。
  await expect(dialog).toContainText("5 minutes");
  expect(twapRequests).toHaveLength(0);

  await dialog.getByTestId("confirm-submit").click();
  await expect(dialog).toBeHidden();
  await expectSuccessToast(page);

  expect(twapRequests).toHaveLength(1);
  const action = (
    twapRequests[0]!.postDataJSON() as {
      action: { twap: { a: number; b: boolean; s: string; r: boolean; m: number; t: boolean } };
    }
  ).action;
  expect(action.twap).toMatchObject({ a: 10_000, b: true, s: "40", r: false, m: 5, t: false });
});
