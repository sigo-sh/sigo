import { expect, test } from "../fixtures/test";

/**
 * 场景：桌面永续行情条在 mock 行情下渲染并保持官方布局与 selector 交互。
 * 前置：确定性 HL 行情基线，1001px 宽屏视口。
 * 动作：读取桌面行情文本与 computed style，再跨 1000px 断点进入 compact 行情头并打开详情。
 * 断言：宽屏隐藏最新价、compact 行情头保留；其余金额与 selector 交互不回归。
 * 安全/清理：只读行情并打开 selector，不触发任何写请求。
 */
test("trade 页在 mock 行情下渲染 header/价格/盘口", async ({ page }) => {
  await page.setViewportSize({ width: 1001, height: 900 });
  await page.goto("/en-US/trade/BTC");

  await expect(page.getByTestId("market-header")).toBeVisible();
  await expect(page.getByTestId("market-last-price")).toBeHidden();
  await expect(page.getByTestId("market-header")).toHaveCSS("height", "44px");
  await expect(page.getByTestId("market-header")).toHaveCSS("overflow-y", "hidden");
  await expect(page.getByTestId("market-max-leverage")).toHaveCSS("cursor", "default");
  await expect(page.getByTestId("market-24h-volume-value")).toHaveText(/^\$/);
  await expect(page.getByTestId("market-open-interest-value")).toHaveText(/^\$/);
  await expect(page.getByTestId("market-24h-change-value")).toHaveText(/^[-+]?\S+ \/ [-+]?\S+%$/);
  await expect(page.getByTestId("market-funding-value")).toHaveText(
    /^-?\d+\.\d{4}% ?\d{2}:\d{2}:\d{2}$/,
  );

  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(page.getByTestId("mobile-market-header")).toBeVisible();
  await expect(page.getByTestId("market-last-price")).toBeVisible();
  await expect(page.getByTestId("market-last-price")).not.toBeEmpty();
  await page.getByTestId("mobile-market-header-toggle").click();
  await expect(page.getByTestId("market-24h-volume-value")).toHaveText(/^\$/);
  await expect(page.getByTestId("market-open-interest-value")).toHaveText(/^\$/);
  await expect(page.getByTestId("market-funding-value")).toHaveText(
    /^-?\d+\.\d{4}% ?\d{2}:\d{2}:\d{2}$/,
  );

  await page.getByTestId("market-symbol-trigger").click();
  await expect(page.getByTestId("symbol-selector-search")).toBeVisible();

  // 机制级证据：mock 帧经 HyperliquidTransport 单扇出口到达 app
  const stats = await page.evaluate(
    () =>
      (window as unknown as { __hlTap?: { stats(): Record<string, number> } }).__hlTap?.stats() ??
      {},
  );
  expect(stats["allMids"] ?? 0).toBeGreaterThan(0);
  expect(Object.keys(stats).some((k) => k.startsWith("l2:"))).toBe(true);
});
