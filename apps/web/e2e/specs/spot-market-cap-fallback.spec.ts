import { expect, test } from "../fixtures/test";

const SPOT_ASSET_CTXS_FRAME = {
  channel: "spotAssetCtxs",
  data: [
    {
      coin: "PURR/USDC",
      markPx: "4.5795",
      midPx: "4.60235",
      prevDayPx: "4.6252",
      dayNtlVlm: "2104.2832",
      circulatingSupply: "198730257.8314400017",
    },
  ],
};

/**
 * 场景：CoinGecko Market Cap BFF 失败时，MarketSelector 静默回退自算值。
 * 前置：确定性 HL fixture 提供 PURR spot 行，BFF 固定返回 502。
 * 动作：进入交易页后打开 selector，再切到 Spot tab（Market Cap 列只在 Spot 列模板里）。
 * 断言：打开前不请求 BFF；打开后发起请求；行内显示自算 Market Cap 且无错误 UI。
 * 安全/清理：全程密闭网 mock，无写入，无需清理。
 */
test("MarketSelector 在 Market Cap BFF 失败时静默回退自算值", async ({ page, hlMockHandle }) => {
  let marketCapRequestCount = 0;
  let marketCapFailureCount = 0;
  await page.route(/\/api\/market\/spot-market-caps/, async (route) => {
    marketCapRequestCount += 1;
    await route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({ error: "upstream unavailable" }),
    });
    marketCapFailureCount += 1;
  });

  await page.goto("/en-US/trade/BTC");
  await expect(page.getByTestId("market-symbol-trigger")).toBeVisible();
  expect(marketCapRequestCount).toBe(0);

  await page.getByTestId("market-symbol-trigger").click();
  await expect.poll(() => marketCapRequestCount).toBeGreaterThan(0);
  await expect.poll(() => hlMockHandle.wsSubscriberCount("spotAssetCtxs")).toBeGreaterThan(0);
  hlMockHandle.emitWs("spotAssetCtxs", SPOT_ASSET_CTXS_FRAME);
  await expect.poll(() => marketCapFailureCount).toBe(2);

  // Market Cap 列只在 Spot tab 的列模板里（spec §6）；关键词会进全局搜索态（混排列），故不搜索。
  await page.getByTestId("market-tab-spot").click();

  const dropdown = page.getByTestId("market-selector-dropdown");
  const row = page.getByTestId("symbol-row-PURR/USDC");
  await expect(row).toBeVisible();
  await expect(row).toContainText("$910.09M");
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await expect(dropdown.getByRole("alert")).toHaveCount(0);
  await expect(dropdown).not.toContainText("upstream unavailable");
});
