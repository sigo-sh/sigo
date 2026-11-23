import type { Locator } from "@playwright/test";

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

function headerIds(headers: Locator): Promise<ReadonlyArray<string | null>> {
  return headers.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")));
}

/**
 * 场景：交易页 MarketSelector 的列模板按视图切换（spec §6），表头即排序预设（spec §5）。
 * 前置：确定性 HL fixture 同时提供 BTC perp、PURR spot 与 outcome tab。
 * 动作：打开选择器，依次查看 All、Crypto、Spot、全局搜索与 Outcome，点表头切预设。
 * 断言：各视图列集合正确；24h 表头在 gainers / losers 间切换；混排视图不提供 OI、带类型徽章；
 *      perp 行带杠杆徽章与双值涨跌；桌面尺寸不变。
 * 安全/清理：全程密闭网 mock，无写入，无需清理。
 */
test("MarketSelector 按视图切换列模板与排序预设", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/BTC");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId("market-symbol-trigger").click();
  await expect.poll(() => hlMockHandle.wsSubscriberCount("spotAssetCtxs")).toBeGreaterThan(0);
  hlMockHandle.emitWs("spotAssetCtxs", SPOT_ASSET_CTXS_FRAME);

  const dropdown = page.getByTestId("market-selector-dropdown");
  await expect(dropdown).toHaveCSS("width", "780px");
  await expect(dropdown).toHaveCSS("max-height", "560px");
  const columnHeaders = dropdown.locator('[data-testid^="symbol-th-"]');

  // All（混排）：Market · Last Price · 24h Change · 24h Volume。
  expect(await headerIds(columnHeaders)).toEqual([
    "symbol-th-market",
    "symbol-th-lastPrice",
    "symbol-th-change24h",
    "symbol-th-volume24h",
  ]);
  await expect(page.getByTestId("symbol-th-volume24h").locator("svg")).toHaveAttribute(
    "data-sort-preset",
    "volume",
  );
  await expect(page.getByTestId("symbol-th-lastPrice")).toBeDisabled();
  const change = page.getByTestId("symbol-th-change24h");
  await change.click();
  await expect(change.locator("svg")).toHaveAttribute("data-sort-preset", "gainers");
  await change.click();
  await expect(change.locator("svg")).toHaveAttribute("data-sort-preset", "losers");
  await page.getByTestId("symbol-th-volume24h").click();

  await page.getByTestId("symbol-selector-search").fill("BTC");
  const btcRow = page.getByTestId("symbol-row-BTC");
  await expect(btcRow).toContainText(/-?[\d,.]+ \/ [+-]?[\d.]+%/);
  await expect(page.getByTestId("symbol-leverage-BTC")).toHaveText(/\d+x/);
  await page.getByTestId("symbol-selector-search").fill("");

  // Crypto：多出 8h Funding 与 Open Interest，OI 预设可点。
  await page.getByTestId("market-tab-crypto").click();
  expect(await headerIds(columnHeaders)).toEqual([
    "symbol-th-market",
    "symbol-th-lastPrice",
    "symbol-th-change24h",
    "symbol-th-funding8h",
    "symbol-th-volume24h",
    "symbol-th-openInterest",
  ]);
  await expect(page.getByTestId("symbol-th-funding8h")).toHaveText("8h Funding");
  await page.getByTestId("symbol-th-openInterest").click();
  await expect(page.getByTestId("symbol-th-openInterest").locator("svg")).toHaveAttribute(
    "data-sort-preset",
    "openInterest",
  );

  // Spot：Market Cap，没有 funding / OI；类别 tab 内不标类型徽章。
  await page.getByTestId("market-tab-spot").click();
  expect(await headerIds(columnHeaders)).toEqual([
    "symbol-th-market",
    "symbol-th-lastPrice",
    "symbol-th-change24h",
    "symbol-th-volume24h",
    "symbol-th-marketCap",
  ]);
  await expect(page.getByTestId("symbol-kind-PURR/USDC")).toHaveCount(0);

  // 全局搜索（混排）：PURR spot 行标类型徽章；偏好是 OI 时混排视图按 volume 排。
  await page.getByTestId("symbol-selector-search").fill("PURR");
  await expect(page.getByTestId("market-search-scope")).toBeVisible();
  await expect(page.getByTestId("symbol-kind-PURR/USDC")).toHaveText("Spot");
  await expect(page.getByTestId("symbol-th-openInterest")).toHaveCount(0);
  await expect(dropdown.locator("svg[data-sort-preset]")).toHaveCount(0);
  await page.getByTestId("symbol-selector-search").fill("");

  // Outcome：Chance · 24h Volume · Open Interest（读模型无到期字段 ⇒ 无 Expiry 列）。
  await page.getByTestId("market-tab-outcome").click();
  expect(await headerIds(columnHeaders)).toEqual([
    "symbol-th-market",
    "symbol-th-chance",
    "symbol-th-volume24h",
    "symbol-th-openInterest",
  ]);
});

test("MarketSelector 在移动端占满视口", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("market-symbol-trigger").click();

  const dropdown = page.getByTestId("market-selector-dropdown");
  await expect(dropdown).toHaveCSS("width", "390px");
  await expect(dropdown).toHaveCSS("height", "844px");
});
