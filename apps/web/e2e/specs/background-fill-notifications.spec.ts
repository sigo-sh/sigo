import { expect, test } from "../fixtures/test";

/**
 * SIGLA-335：Trade setting 必须真实控制账户级 notification wire subscription；重新开启后，
 * 服务端原文只映射成一次 success toast。低层集成测覆盖 account rebind/teardown，本 spec 专守
 * settings UI → persisted store → 根生命周期组件 → HL WebSocket → 全局 toast 的跨 provider 装配。
 */
test("后台成交通知开关 unsubscribe/resubscribe，服务端消息只展示一次", async ({
  page,
  hlMockHandle,
}) => {
  await page.goto("/en-US/trade/BTC");
  await expect.poll(() => hlMockHandle.wsSubscriberCount("notification")).toBe(1);

  await page.getByTestId("trade-settings-trigger").click();
  await page.getByTestId("trade-settings-tab-feature").click();
  const toggle = page.getByTestId("background-fill-notifications-toggle");
  await expect(toggle).toBeChecked();

  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(() => hlMockHandle.wsSubscriberCount("notification")).toBe(0);

  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => hlMockHandle.wsSubscriberCount("notification")).toBe(1);

  hlMockHandle.emitWs("notification", {
    channel: "notification",
    data: { notification: "Resting order filled: Sold 0.01 ETH at $2359.4" },
  });

  const fillToast = page.locator('[data-sonner-toast][data-type="success"]', {
    hasText: "Resting order filled: Sold 0.01 ETH at $2359.4",
  });
  await expect(fillToast).toHaveCount(1);
});
