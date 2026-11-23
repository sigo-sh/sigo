import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { loadOrderBookFixture } from "../differential/order-book/orderBookFixture";
import { expect, test } from "../fixtures/test";

test.use({
  hlMock: {
    info: {
      orderStatus: {
        status: "order",
        order: {
          order: { oid: 10_000, sz: "0.001" },
          status: "canceled",
          statusTimestamp: 1_787_000_000_000,
        },
      },
    },
  },
});

/**
 * 场景：永续下单面板遵守全局下单确认设置。
 * 前置：确定性 TradingReady + BTC 盘口基线。
 * 动作：打开 Pro 下拉并选择 Chase。
 * 断言：确认后全局风险横幅出现；跨主区导航后会话仍运行，返回 Trade 后仍可 Terminate。
 * 安全/清理：确定性 /exchange mock；测试结束销毁浏览器 context，runner 随标签页停止。
 */
test("Chase 跨路由继续追价并显示全局风险横幅", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/BTC");
  const exchangeActions: Array<{ type?: string; orders?: Array<{ b?: boolean }> }> = [];
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    const body = request.postDataJSON() as {
      action?: { type?: string; orders?: Array<{ b?: boolean }> };
    } | null;
    if (body?.action) exchangeActions.push(body.action);
  });

  const chaseTab = page.getByTestId("tab-chase");
  await expect(chaseTab).toBeVisible();
  await chaseTab.click();
  await expect(page.getByTestId("chase-active-empty")).toBeVisible();
  await page.getByTestId("chase-history-tab").click();
  await expect(page.getByTestId("chase-history-empty")).toBeVisible();
  await page.getByTestId("chase-active-tab").click();

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
  const chaseOption = page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.chase);
  await expect(chaseOption).toBeVisible();
  await chaseOption.click();

  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("Chase");
  await expect(page.getByTestId("chase-lifecycle-alert")).toHaveCount(0);
  await page.getByTestId("order-type-help").click();
  const help = page.getByRole("dialog", { name: "Chase", exact: true });
  await expect(help).toContainText("Any remaining order stays in Open Orders and can still fill.");
  await expect(help).toContainText("Terminate stops chasing and cancels the remaining order.");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(page.getByTestId("price-input")).toHaveCount(0);
  await expect(page.getByTestId("chase-price-display")).toBeVisible();
  await page.getByTestId("size-input").fill("0.001");
  await page.getByTestId("submit-order").click();

  const confirmDialog = page.getByTestId("order-confirm-dialog");
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog).toContainText("Price");
  await expect(confirmDialog).toContainText("Chase");
  await expect(confirmDialog).toContainText("Est. Liquidation Price");
  // SIGLA-1320：签名前的确认弹窗必出完整 Chase 生命周期说明，不受横幅隐藏偏好影响。
  await expect(confirmDialog.getByTestId("confirm-chase-lifecycle")).toContainText(
    "Any remaining order stays in Open Orders and can still fill.",
  );
  await expect(page.getByTestId("chase-terminate-btn")).toHaveCount(0);

  await page.getByTestId("confirm-submit").click();
  await expect(confirmDialog).toBeHidden();
  await expect(page.getByTestId("chase-terminate-btn")).toBeVisible();
  await expect(page.getByTestId("chase-risk-banner")).toContainText(
    "Chase is running in this tab. Keep it open.",
  );

  await page.getByTestId("nav-portfolio").click();
  await expect(page).toHaveURL(/\/portfolio/);
  await expect(page.getByTestId("chase-risk-banner")).toBeVisible();

  const initialBook = loadOrderBookFixture();
  const initialOrder = exchangeActions.find((action) => action.type === "order");
  expect(initialOrder).toBeDefined();
  const isBuy = initialOrder?.orders?.[0]?.b === true;
  const repricedBook = {
    ...initialBook,
    time: initialBook.time + 1_000,
    levels: [
      initialBook.levels[0].map((level, index) =>
        index === 0 && isBuy ? { ...level, px: "58640.0" } : level,
      ),
      initialBook.levels[1].map((level, index) =>
        index === 0 && !isBuy ? { ...level, px: "58640.0" } : level,
      ),
    ],
  } as const;
  await expect.poll(() => hlMockHandle.wsSubscriberCount("bbo")).toBeGreaterThan(0);
  hlMockHandle.emitWs("bbo", {
    channel: "bbo",
    data: {
      coin: repricedBook.coin,
      time: repricedBook.time,
      bbo: [repricedBook.levels[0]?.[0] ?? null, repricedBook.levels[1]?.[0] ?? null],
    },
  });
  await expect
    .poll(() => exchangeActions.filter((action) => action.type === "order").length)
    .toBeGreaterThanOrEqual(2);
  expect(exchangeActions.some((action) => action.type === "cancel")).toBe(true);

  await page.evaluate(() => {
    window.history.pushState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByTestId("landing-page")).toBeVisible();
  await expect(page.getByTestId("chase-risk-banner")).toBeVisible();

  await page.getByTestId("landing-launch-cta").click();
  await expect(page).toHaveURL(/\/bot$/);
  // 站内导航回交易页（`page.goto` 是整页重载，会把内存里的 Chase 会话一并清掉，测不到「跨路由继续」）。
  await page.getByTestId("nav-trade").click();
  await expect(page).toHaveURL(/\/trade\//);
  await page.getByTestId("tab-chase").click();
  await expect(page.getByTestId("chase-terminate-btn")).toBeVisible();

  await page.getByTestId("chase-terminate-btn").click();
  await expect(page.getByTestId("chase-risk-banner")).toHaveCount(0);
});
