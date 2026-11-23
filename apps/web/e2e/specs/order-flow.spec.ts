import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

/**
 * 能力样板：下单全流程（确定性层，marquee）。
 * 填 size → 提交市价买 → 本地真签 EIP-712 → mock /exchange 回 filled ack → UI 展示 HL 成交反馈。
 * 断言到「提交的订单确实正确」（方向/size/非只减仓）——抓 AI 生成下单最易犯的下反方向/错量。
 */
test.use({
  hlMock: {
    exchange: (action) =>
      action.type === "order"
        ? {
            status: "ok",
            response: {
              type: "order",
              data: { statuses: [{ filled: { oid: 10_000, totalSz: "0.001", avgPx: "50000" } }] },
            },
          }
        : { status: "ok", response: { type: "default" } },
  },
});

test(
  "市价买单：提交的 /exchange 订单方向与 size 正确 + 成功反馈",
  { tag: "@smoke" },
  async ({ page }) => {
    await page.goto("/en-US/trade/BTC");

    const panel = page.getByTestId("create-order-panel");
    await expect(panel).toBeVisible();

    // 切到市价 tab（testid，不依赖 i18n 文案）
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();

    // 填 size（语义 testid，不依赖面板 DOM 结构）
    await page.getByTestId("size-input").fill("0.001");

    const submitOrder = page.getByTestId("submit-order");
    await expect(submitOrder).toBeEnabled();

    // 捕获真正下单的 /exchange 请求（onboarding 的 approveAgent/Fee 已在就绪前发过，按 action.type 过滤）
    const orderReqP = page.waitForRequest((req) => {
      if (!/\/exchange$/.test(req.url())) return false;
      try {
        return (req.postDataJSON() as { action?: { type?: string } })?.action?.type === "order";
      } catch {
        return false;
      }
    });

    await submitOrder.click();
    // 确定性层 confirmBeforeOrder 被 fixture pin 为 true → 二次确认必现（无条件，能抓「该弹没弹」回归）
    const confirm = page.getByTestId("confirm-submit");
    await expect(confirm).toBeVisible();
    await confirm.click();

    const body = (await orderReqP).postDataJSON() as {
      action: {
        orders: Array<{ b: boolean; r: boolean; s: string; t: { limit?: { tif?: string } } }>;
      };
    };
    expect(body.action.orders.length, "至少提交一单").toBeGreaterThan(0);
    const order = body.action.orders[0]!;
    expect(order.b, "b=true 表示买/做多").toBe(true);
    expect(order.r, "r=false 表示非只减仓").toBe(false);
    expect(Number(order.s)).toBeCloseTo(0.001, 5);
    expect(order.t.limit?.tif, "市价单走 FrontendMarket").toBe("FrontendMarket");

    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("0.001 BTC bought at average price $50000");
  },
);
