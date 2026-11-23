/**
 * 场景：附带 TP/SL 的限价父单仅部分腿被 HL 接受。
 * 前置：确定性 fixture 已进入 TradingReady，父单与 TP accepted、SL explicit rejected。
 * 动作：填写 BTC parent + TP + SL，单次确认后提交 normalTpsl bulk action。
 * 断言：只写一次且三腿参数不串；warning 准确表达 partial，确认层按终态关闭。
 * 安全/清理：HL 读写均由密闭网 mock 接管，无真实订单，无需清理。
 */
import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

interface SubmittedOrder {
  readonly a: number;
  readonly b: boolean;
  readonly c: string;
  readonly p: string;
  readonly r: boolean;
  readonly s: string;
  readonly t: {
    readonly limit?: { readonly tif?: string };
    readonly trigger?: {
      readonly isMarket?: boolean;
      readonly tpsl?: string;
      readonly triggerPx?: string;
    };
  };
}

interface SubmittedAction {
  readonly grouping?: string;
  readonly orders?: readonly SubmittedOrder[];
  readonly type?: string;
}

let placementCount = 0;
let submittedAction: SubmittedAction | undefined;

function requireSubmittedAction(): SubmittedAction {
  if (submittedAction === undefined) throw new Error("测试夹具未捕获 order action");
  return submittedAction;
}

test.use({
  hlMock: {
    exchange: (action) => {
      if (action.type !== "order") {
        return { status: "ok", response: { type: "default" } };
      }
      placementCount += 1;
      submittedAction = action as unknown as SubmittedAction;
      return {
        status: "ok",
        response: {
          type: "order",
          data: {
            statuses: [
              { resting: { oid: 30_001 } },
              "waitingForTrigger",
              { error: "invalid stop loss" },
            ],
          },
        },
      };
    },
  },
});

test("attached TP/SL 部分成功：三腿不串写、warning 后关闭且不重放整组", async ({ page }) => {
  placementCount = 0;
  submittedAction = undefined;
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.limit).click();
  await page.getByTestId("price-input").fill("50000");
  await page.getByTestId("size-input").fill("0.001");
  await page.getByTestId("tpsl-checkbox").click();
  await page.getByTestId("tp-trigger-input").fill("60000");
  await page.getByTestId("sl-trigger-input").fill("40000");
  await page.getByTestId("submit-order").click();

  const dialog = page.getByTestId("order-confirm-dialog");
  await expect(dialog).toBeVisible();
  await page.getByTestId("confirm-submit").click();
  await expect.poll(() => placementCount).toBe(1);

  const toast = page.locator("[data-sonner-toast]").first();
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute("data-type", "warning");
  await expect(toast).toContainText("Order was partially accepted");
  await expect(dialog).toBeHidden();

  expect(placementCount, "mixed terminal outcome 不得重放整个 group").toBe(1);
  const submitted = requireSubmittedAction();
  expect(submitted.grouping).toBe("normalTpsl");
  // market TP/SL 保护限价 = triggerPx × 0.90（卖腿，ATTACHED_TPSL_MAX_SLIPPAGE_BPS 固定 10%，SIGLA-1143）。
  expect(submitted.orders).toEqual([
    {
      a: 3,
      b: true,
      p: "50000",
      s: "0.001",
      r: false,
      c: expect.stringMatching(/^0x[0-9a-f]{32}$/i),
      t: { limit: { tif: "Gtc" } },
    },
    {
      a: 3,
      b: false,
      p: "54000",
      s: "0.001",
      r: true,
      c: expect.stringMatching(/^0x[0-9a-f]{32}$/i),
      t: { trigger: { isMarket: true, triggerPx: "60000", tpsl: "tp" } },
    },
    {
      a: 3,
      b: false,
      p: "36000",
      s: "0.001",
      r: true,
      c: expect.stringMatching(/^0x[0-9a-f]{32}$/i),
      t: { trigger: { isMarket: true, triggerPx: "40000", tpsl: "sl" } },
    },
  ]);
  expect(new Set(submitted.orders?.map((order) => order.c)).size).toBe(3);
});
