import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

/**
 * 场景：桌面 Chase 开启 Max Chase Distance 后仍能直接操作表单尾部。
 * 前置：1920×1170 + 确定性 TradingReady + BTC 盘口基线。
 * 动作：切换 Chase、开启最大追价距离并填写 Size。
 * 断言：控件顺序 Size → Reduce Only → Max Chase Distance → Distance；Max Bid 绝对边界可见；Reduce Only、提交按钮、footer 均在 Account 面板之前，按钮中心命中按钮自身。
 * 安全/清理：只填写表单，不提交订单；HL 网络由密闭网 mock 接管。
 */
test("Chase 最大追价距离不会让 Account 面板遮住提交区", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.chase).click();
  await page.getByTestId("chase-distance-toggle").click();
  await page.getByTestId("chase-distance-input").fill("1");
  await page.getByTestId("size-input").fill("0.01");

  const order = await page.evaluate(() => {
    const top = (id: string): number | null =>
      document.querySelector<HTMLElement>(`[data-testid=${id}]`)?.getBoundingClientRect().top ??
      null;
    return {
      size: top("size-input"),
      reduceOnly: top("reduce-only-checkbox"),
      toggle: top("chase-distance-toggle"),
      distance: top("chase-distance-input"),
    };
  });
  expect(order.size).not.toBeNull();
  expect(order.size ?? 0).toBeLessThan(order.reduceOnly ?? 0);
  expect(order.reduceOnly ?? 0).toBeLessThan(order.toggle ?? 0);
  expect(order.toggle ?? 0).toBeLessThan(order.distance ?? 0);

  await expect(page.getByTestId("chase-boundary-preview")).toHaveText(/^Max Bid [\d,.]+$/);

  const geometry = await page.evaluate(() => {
    const reduceOnly = document.querySelector<HTMLElement>("[data-testid=reduce-only-checkbox]");
    const submit = document.querySelector<HTMLElement>("[data-testid=submit-order]");
    const footer = document.querySelector<HTMLElement>("[data-testid=order-footer]");
    const account = document.querySelector<HTMLElement>("[data-testid=trade-account-panel]");
    if (!reduceOnly || !submit || !footer || !account) return null;

    const reduceOnlyRect = reduceOnly.getBoundingClientRect();
    const submitRect = submit.getBoundingClientRect();
    const footerRect = footer.getBoundingClientRect();
    const accountRect = account.getBoundingClientRect();
    const activityPanel = document.querySelector<HTMLElement>(
      "[data-testid=trade-positions-panel]",
    );
    const activityRect = activityPanel?.getBoundingClientRect();
    return {
      reduceOnlyBottom: reduceOnlyRect.bottom,
      submitBottom: submitRect.bottom,
      footerBottom: footerRect.bottom,
      accountTop: accountRect.top,
      activityTop: activityRect?.top ?? null,
      viewportBottom: window.innerHeight,
    };
  });

  expect(geometry).not.toBeNull();
  expect(geometry?.reduceOnlyBottom).toBeLessThanOrEqual(geometry?.accountTop ?? 0);
  expect(geometry?.submitBottom).toBeLessThanOrEqual(geometry?.accountTop ?? 0);
  expect(geometry?.footerBottom).toBeLessThanOrEqual(geometry?.accountTop ?? 0);
  expect(geometry?.footerBottom).toBeLessThanOrEqual(geometry?.viewportBottom ?? 0);
  expect(geometry?.activityTop).toBe(geometry?.accountTop);
  await page.getByTestId("submit-order").click({ trial: true });
});
