import { expect, test } from "../fixtures/test";

/**
 * 场景：交易页 MarketSelector 的 6 tab IA、键位与单 key 偏好恢复（ADR-0142 / spec §7–§9）。
 * 前置：确定性 HL fixture，浏览器 localStorage 为空。
 * 动作：Ctrl+K 打开，搜索框聚焦时用左右键切到 Spot，设置计价币子类 / Strict / 排序预设并刷新；
 *      再用全局搜索 + Ctrl+S + Enter 收藏并切换市场。
 * 断言：首次默认 All + Strict，开关只在 All / Spot 露出且两 tab 共享同一个值；
 *      刷新后 tab / 子类 / Strict / 预设恢复且只写 `sigla.market-selector.v1`；
 *      旧 key 不再读写；快捷键生效。
 * 安全/清理：全程密闭网 mock，只写当前测试浏览器的 localStorage。
 */
test("MarketSelector 6 tab、键位与单 key 偏好保持一致", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  await expect(page.getByTestId("market-symbol-trigger")).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId("symbol-selector-search")).toBeFocused();
  await expect(page.getByTestId("market-tab-all")).toHaveAttribute("data-state", "active");
  // Strict 开关在 All 与 Spot 露出、默认 Strict；类别 tab 不露出（ADR-0143）。
  await expect(page.getByTestId("market-strict-strict")).toHaveAttribute("data-state", "on");

  for (const tab of ["crypto", "tradfi"]) {
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId(`market-tab-${tab}`)).toHaveAttribute("data-state", "active");
    await expect(page.getByTestId("market-strict-strict")).toHaveCount(0);
  }
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("market-tab-spot")).toHaveAttribute("data-state", "active");
  await expect(page.getByTestId("market-subtab-spot-USDC")).toBeVisible();

  await page.getByTestId("market-subtab-spot-USDC").click();
  await page.getByTestId("market-strict-all").click();
  await page.getByTestId("symbol-th-change24h").click();
  await expect(page.getByTestId("symbol-th-change24h").locator("svg")).toHaveAttribute(
    "data-sort-preset",
    "gainers",
  );

  await page.reload();
  await expect(page.getByTestId("market-symbol-trigger")).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId("market-tab-spot")).toHaveAttribute("data-state", "active");
  await expect(page.getByTestId("market-subtab-spot-USDC")).toHaveAttribute("data-state", "active");
  await expect(page.getByTestId("market-strict-all")).toHaveAttribute("data-state", "on");
  await expect(page.getByTestId("symbol-th-change24h").locator("svg")).toHaveAttribute(
    "data-sort-preset",
    "gainers",
  );
  const stored = await page.evaluate(() => ({
    next: localStorage.getItem("sigla.market-selector.v1"),
    legacy: localStorage.getItem("hl-market-selector-v3"),
  }));
  expect(JSON.parse(stored.next ?? "null")).toMatchObject({
    version: 1,
    mainTab: "spot",
    subTabs: { spot: "USDC" },
    sortPreset: "gainers",
    strict: false,
  });
  expect(stored.legacy).toBeNull();

  // Strict 是全局单一值：Spot 切到 All 后，All tab 的开关同为 All；Strict 关时搜索也放出非白名单 spot。
  await page.getByTestId("market-tab-all").click();
  await expect(page.getByTestId("market-strict-all")).toHaveAttribute("data-state", "on");
  await page.getByTestId("symbol-selector-search").fill("PURR/USDC");
  await expect(page.getByTestId("market-search-scope")).toHaveText("Search all · 2 results");
  await page.getByTestId("symbol-selector-search").fill("");
  await page.getByTestId("market-strict-strict").click();
  await page.getByTestId("market-tab-spot").click();
  await expect(page.getByTestId("market-strict-strict")).toHaveAttribute("data-state", "on");

  // 关键词非空即全局搜索态：tab 栏换成命中数，列表范围与当前 tab 无关、遵守 Strict（此时为开）。
  await page.getByTestId("symbol-selector-search").fill("PURR/USDC");
  await expect(page.getByTestId("market-search-scope")).toHaveText("Search all · 1 result");
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("symbol-favorite-PURR/USDC")).toHaveAttribute(
    "aria-label",
    "Remove from favorites",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("market-display-name")).toHaveText("PURR/USDC");

  await expect(page.getByTestId("market-symbol-trigger")).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId("symbol-selector-search")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("symbol-selector-search")).toHaveCount(0);
});
