import { SPOT_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

const spotBbo = {
  channel: "bbo",
  data: {
    coin: "PURR/USDC",
    time: 1_787_000_000_000,
    bbo: [
      { px: "4.5", sz: "100", n: 1 },
      { px: "4.6", sz: "100", n: 1 },
    ],
  },
} as const;

test.use({
  hlMock: {
    ws: { bbo: spotBbo },
    info: {
      orderStatus: {
        status: "order",
        order: {
          order: { oid: 10_000, sz: "3" },
          status: "canceled",
          statusTimestamp: 1_787_000_000_000,
        },
      },
    },
  },
});

/**
 * 场景：Spot Chase 从 Trade 导航到 Portfolio 后继续运行。
 * 前置：确定性 TradingReady + PURR/USDC 盘口，/exchange 与 orderStatus 全由 mock 接管。
 * 动作：启动 Spot Chase → 导航 Portfolio → 推送更优 BBO。
 * 断言：全局横幅跨路由保留；runner 继续 cancel + 提交第二条追价腿。
 * 安全/清理：无真实网络或订单；测试结束销毁浏览器 context，runner 随标签页停止。
 */
test("Spot Chase 跨路由继续追价并保留全局风险横幅", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/PURR/USDC");
  const exchangeActions: Array<{ type?: string; orders?: Array<{ a?: number }> }> = [];
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    const body = request.postDataJSON() as {
      action?: { type?: string; orders?: Array<{ a?: number }> };
    } | null;
    if (body?.action) exchangeActions.push(body.action);
  });

  const form = page.getByTestId("spot-order-form");
  await form.getByTestId(SPOT_ORDER_TYPE_TEST_ID.pro).click();
  await page.getByTestId(SPOT_ORDER_TYPE_TEST_ID.chase).click();
  await expect(form.getByTestId("chase-lifecycle-alert")).toHaveCount(0);
  await form.getByTestId("order-type-help").click();
  const help = page.getByRole("dialog", { name: "Chase", exact: true });
  await expect(help).toContainText("Any remaining order stays in Open Orders and can still fill.");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await form.getByTestId("spot-size-input").fill("3");
  await form.getByTestId("submit-order").click();
  // 确定性 fixture 钉 confirmBeforeOrder=true：Chase 也先过下单确认（含浏览器内追价的风险说明）。
  const confirm = page.getByTestId("spot-order-confirm-dialog");
  await expect(confirm).toContainText("Chase runs in this browser tab.");
  await confirm.getByTestId("confirm-submit").click();
  await expect(page.getByTestId("chase-risk-banner")).toBeVisible();

  await page.getByTestId("nav-portfolio").click();
  await expect(page).toHaveURL(/\/portfolio/);
  await expect(page.getByTestId("chase-risk-banner")).toBeVisible();

  await expect.poll(() => hlMockHandle.wsSubscriberCount("bbo")).toBeGreaterThan(0);
  hlMockHandle.emitWs("bbo", {
    ...spotBbo,
    data: {
      ...spotBbo.data,
      time: spotBbo.data.time + 1_000,
      bbo: [
        { px: "4.6", sz: "100", n: 1 },
        { px: "4.7", sz: "100", n: 1 },
      ],
    },
  });

  await expect
    .poll(
      () =>
        exchangeActions.filter(
          (action) => action.type === "order" && action.orders?.[0]?.a === 10_000,
        ).length,
    )
    .toBeGreaterThanOrEqual(2);
  expect(exchangeActions.some((action) => action.type === "cancel")).toBe(true);
});
