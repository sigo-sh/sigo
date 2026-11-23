import { expect, test } from "../fixtures/test";

/**
 * 场景：最小窗口（1280×800）打开交易页，账户区首屏可见（稿 `defChartH`）；宽度 < 1440 盘口与成交合并为 tab。
 * 前置：确定性 ETH 行情，布局尺寸为默认（未拖拽记忆）。
 * 动作：按视口打开 /trade/ETH。
 * 断言：窗口高 < 900 时账户区底边落在视口内；盘口 / 成交页签同在。
 *       1440×900 取舒适高 680、外层 surface 滚动（稿 `vh >= 900`），不要求首屏。
 * 安全/清理：只读，不签名、不下单。
 */
test("1280×800：账户区首屏可见，盘口与成交合并为 tab", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/en-US/trade/ETH");

  const summary = page.getByTestId("trade-account-summary");
  await expect(summary).toBeVisible();
  await expect
    .poll(async () => {
      const box = await summary.boundingBox();
      return box === null ? Infinity : box.y + box.height;
    })
    .toBeLessThanOrEqual(800);
  await expect(page.getByTestId("tab-orderbook")).toBeVisible();
  await expect(page.getByTestId("tab-trades")).toBeVisible();
});

test("1440×900：宽屏沿用存储版式，Stacked / Large 可选", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en-US/trade/ETH");

  await page.getByTestId("market-panel-layout-menu").click();
  await expect(page.getByTestId("market-panel-layout-stacked")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(page.getByTestId("market-panel-layout-narrow-hint")).toBeHidden();
});
