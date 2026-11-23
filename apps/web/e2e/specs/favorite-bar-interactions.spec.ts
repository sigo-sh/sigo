import { expect, test } from "../fixtures/test";

/**
 * 场景：收藏栏混排、显示偏好跨刷新保持，以及溢出横滚的真实 DOM 装配。
 * 前置：密闭 HL 录制基线、独立空存储、1200px desktop。
 * 动作：通过选择器真实收藏 14 个 Perp，切 $/% 并刷新，点击箭头与滚轮；再删除本场景收藏。
 * 断言：零收藏隐藏，默认 %，非法偏好回 %，模式恢复；名称排序，32px 渐隐、220px 平滑步长、端点箭头与单项无溢出释放滚轮。
 * 安全/清理：只有测试浏览器的本地 UI 偏好，不调用金融写口；所有网络由 fixture 接管。
 */
test("收藏栏偏好、排序与横滚在刷新后仍可用", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto("/en-US/trade/BTC");
  const bar = page.getByTestId("favorite-bar");
  const scroll = page.getByTestId("favorite-bar-scroll");
  const change = page.getByTestId("favorite-mode-change");
  const price = page.getByTestId("favorite-mode-price");
  await expect(page.getByTestId("market-symbol-trigger")).toBeVisible();
  await expect(bar).toHaveCount(0);

  await page.getByTestId("market-symbol-trigger").click();
  await page.getByTestId("market-tab-crypto").click();
  const coins = [
    "BTC",
    "ETH",
    "SOL",
    "DOGE",
    "BNB",
    "OP",
    "AVAX",
    "NEAR",
    "ATOM",
    "ADA",
    "HBAR",
    "APT",
    "WLD",
    "LIT",
  ];
  for (const coin of coins) {
    await page.getByTestId("symbol-selector-search").fill(coin);
    await page.getByTestId(`symbol-favorite-${coin}`).click();
  }
  await page.keyboard.press("Escape");
  const items = scroll.getByRole("button");
  await expect(items).toHaveCount(14);
  await expect(bar).toBeVisible();
  await expect(change).toHaveAttribute("aria-checked", "true");
  const sorted = [
    "ADA",
    "APT",
    "ATOM",
    "AVAX",
    "BNB",
    "BTC",
    "DOGE",
    "ETH",
    "HBAR",
    "LIT",
    "NEAR",
    "OP",
    "SOL",
    "WLD",
  ];
  for (const [index, coin] of sorted.entries()) {
    await expect(items.nth(index)).toHaveText(new RegExp(`^${coin}-USDC`));
  }
  await expect(items.nth(5)).toContainText("%");
  await page.reload();
  await expect(change).toHaveAttribute("aria-checked", "true");
  await expect(items).toHaveCount(14);
  await price.click();
  await expect(price).toHaveAttribute("aria-checked", "true");
  await expect(items.nth(5)).not.toContainText("%");
  await page.reload();
  await expect(price).toHaveAttribute("aria-checked", "true");
  await expect(items).toHaveCount(14);

  const right = page.getByTestId("favorite-scroll-right");
  const left = page.getByTestId("favorite-scroll-left");
  await expect(right).toBeVisible();
  expect(await right.evaluate((element) => element.getBoundingClientRect().width)).toBe(32);
  expect(await right.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain(
    "linear-gradient",
  );
  await expect(left).toHaveCount(0);
  await right.click();
  await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeCloseTo(220, 0);
  await expect(left).toBeVisible();
  await left.click();
  await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBe(0);
  await scroll.hover();
  await page.mouse.wheel(0, 180);
  await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(100);

  await scroll.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  await expect(left).toBeVisible();
  await expect(right).toHaveCount(0);
  expect(
    await scroll.evaluate((element) => {
      const event = new WheelEvent("wheel", { deltaY: 100, cancelable: true, bubbles: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  ).toBe(false);

  await page.evaluate(() =>
    localStorage.setItem(
      "sigla.favorite-bar.v1",
      JSON.stringify({ state: { mode: "invalid" }, version: 0 }),
    ),
  );
  await page.reload();
  await expect(change).toHaveAttribute("aria-checked", "true");
  await expect(items.nth(5)).toContainText("%");

  await page.getByTestId("market-symbol-trigger").click();
  await page.getByTestId("market-tab-crypto").click();
  for (const coin of coins.slice(1)) {
    await page.getByTestId("symbol-selector-search").fill(coin);
    await page.getByTestId(`symbol-favorite-${coin}`).click();
  }
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toHaveText(/^BTC-USDC/);
  await expect(bar).toBeVisible();
  await expect(right).toHaveCount(0);
  await expect(left).toHaveCount(0);
  expect(
    await scroll.evaluate((element) => {
      const event = new WheelEvent("wheel", { deltaY: 100, cancelable: true, bubbles: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  ).toBe(false);

  await page.getByTestId("market-symbol-trigger").click();
  await page.getByTestId("symbol-selector-search").fill("BTC");
  await page.getByTestId("symbol-favorite-BTC").click();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(scroll).toHaveCount(0);
});
