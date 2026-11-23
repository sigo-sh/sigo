/**
 * 场景：主下单 placement 遭遇 transport failure 后按原 cloid 恢复为 accepted。
 * 前置：确定性 fixture 已进入 TradingReady，`/exchange` 中断，orderStatus 返回 open。
 * 动作：提交 BTC 市价买单并确认。
 * 断言：确认层进入 reconciling 后成功关闭；placement 仅一次，恢复查询使用原 cloid。
 * 安全/清理：HL 读写均由密闭网 mock 接管，无真实订单，无需清理。
 */
import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

let placementCount = 0;
let placementCloid: unknown;
const statusQueryCloids: unknown[] = [];

test.use({
  hlMock: {
    abortExchange: (action) => {
      if (action.type !== "order") return false;
      placementCount += 1;
      placementCloid = (action.orders?.[0] as { c?: unknown } | undefined)?.c;
      return true;
    },
    info: {
      orderStatus: async (request: { oid?: unknown }) => {
        statusQueryCloids.push(request.oid);
        await new Promise((resolve) => setTimeout(resolve, 500));
        return {
          status: "order",
          order: {
            order: { oid: 20_002 },
            status: "open",
            statusTimestamp: Date.now(),
          },
        };
      },
    },
  },
});

test("主下单 transport failure：只按原 cloid 恢复，且 exchange placement 仅一次", async ({
  page,
}) => {
  placementCount = 0;
  placementCloid = undefined;
  statusQueryCloids.length = 0;
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();
  await page.getByTestId("size-input").fill("0.001");
  await page.getByTestId("submit-order").click();

  const dialog = page.getByTestId("order-confirm-dialog");
  const confirm = page.getByTestId("confirm-submit");
  await confirm.click();

  await expect(dialog).toHaveAttribute("data-submission-state", "reconciling");
  await expect(confirm).toBeDisabled();
  await expectSuccessToast(page);
  await expect(dialog).toBeHidden();

  expect(placementCount).toBe(1);
  expect(placementCloid).toMatch(/^0x[0-9a-f]{32}$/i);
  expect(statusQueryCloids).toEqual([placementCloid]);
});
