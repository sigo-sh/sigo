import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

/**
 * 能力样板：限价下单全流程（确定性层，order-flow.spec.ts 市价单的姊妹场景）。
 * 切限价 tab → 填价格+size → 提交买单 → 本地真签 EIP-712 → mock /exchange 回 resting ack → UI 成功反馈。
 * 断言钉在 /exchange payload（协议真相）：p=输入价、t.limit.tif=Gtc、b/s/r 正确——
 * 抓限价单最易犯的回归：价格没带上/被改写、TIF 错落成 Ioc、方向反、误标只减仓。
 */
test(
  "限价买单：提交的 /exchange 订单价格、TIF=Gtc、方向与 size 正确 + 成功反馈",
  { tag: "@smoke" },
  async ({ page }) => {
    await page.goto("/en-US/trade/BTC");

    const panel = page.getByTestId("create-order-panel");
    await expect(panel).toBeVisible();

    // 切到限价 tab（testid，不依赖 i18n 文案）
    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.limit).click();

    // 填限价 + size（价格失焦会经 PerpMarket.formatPrice 对齐 tick，50000 对 BTC 是合法 tick）
    await page.getByTestId("price-input").fill("50000");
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
        orders: Array<{
          b: boolean;
          r: boolean;
          s: string;
          p: string;
          t: { limit?: { tif?: string } };
        }>;
      };
    };
    expect(body.action.orders.length, "至少提交一单").toBeGreaterThan(0);
    const order = body.action.orders[0]!;
    expect(Number(order.p), "限价 = 输入价").toBe(50000);
    expect(order.t.limit?.tif, "限价单默认 TIF 走 Gtc").toBe("Gtc");
    expect(order.b, "b=true 表示买/做多").toBe(true);
    expect(order.r, "r=false 表示非只减仓").toBe(false);
    expect(Number(order.s)).toBeCloseTo(0.001, 5);

    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Limit order placed.");
  },
);
