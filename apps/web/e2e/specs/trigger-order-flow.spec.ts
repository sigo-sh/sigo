/**
 * 场景：主下单面板提交独立 Stop Market 条件单并收到 waitingForTrigger ack。
 * 前置：确定性 fixture 已进入 TradingReady，`/exchange` 返回 waitingForTrigger。
 * 动作：选择 Stop Market，输入 trigger price 与 size，确认买单。
 * 断言：唯一 placement 携原 cloid、trigger 语义、reduceOnly 与 na grouping；accepted 后确认层关闭。
 * 安全/清理：HL 读写均由密闭网 mock 接管，无真实订单，无需清理。
 */
import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

let placementCount = 0;
let placementAction: { grouping?: unknown; orders?: unknown[] } | undefined;

test.use({
  hlMock: {
    exchange: (action) => {
      if (action.type !== "order") {
        return { status: "ok", response: { type: "default" } };
      }
      placementCount += 1;
      placementAction = action;
      return {
        status: "ok",
        response: { type: "order", data: { statuses: ["waitingForTrigger"] } },
      };
    },
  },
});

test(
  "Stop Market：原 cloid 与 trigger payload 只 placement 一次",
  { tag: "@smoke" },
  async ({ page }) => {
    placementCount = 0;
    placementAction = undefined;
    await page.goto("/en-US/trade/BTC");

    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.stopMarket).click();
    await page.getByTestId("trigger-input").fill("70000");
    await page.getByTestId("size-input").fill("0.001");
    await page.getByTestId("submit-order").click();

    const confirmDialog = page.getByTestId("order-confirm-dialog");
    await expect(confirmDialog).toBeVisible();
    await page.getByTestId("confirm-submit").click();
    await expectSuccessToast(page);
    await expect(confirmDialog).toBeHidden();

    expect(placementCount).toBe(1);
    expect(placementAction).toMatchObject({
      type: "order",
      grouping: "na",
      orders: [
        expect.objectContaining({
          c: expect.stringMatching(/^0x[0-9a-f]{32}$/i),
          r: false,
          t: { trigger: { isMarket: true, triggerPx: "70000", tpsl: "sl" } },
        }),
      ],
    });
  },
);
