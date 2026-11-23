import { expect, test } from "../fixtures/test";

/**
 * SIGLA-1028：手机宽度下交易设置抽屉的版式。
 *
 * 场景：375px 用户从顶栏齿轮打开交易设置。
 * 前置：确定性 fixture 已进入 TradingReady。
 * 动作：打开抽屉「设置」tab，把内容区滚到底。
 * 断言：抽屉不越出视口、内容区无横向滚动；内容超一屏时可纵向滚到底。
 * 安全/清理：只读，不改设置、不发订单。
 */
test("375px：抽屉无横向溢出，内容可纵向滚到底", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId("trade-settings-trigger").click();
  await page.getByTestId("trade-settings-tab-feature").click();

  const drawer = page.getByRole("dialog");
  const box = await drawer.boundingBox();
  expect(box, "抽屉已渲染").not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);

  const body = drawer.locator('[data-slot="sheet-body"]');
  const overflow = await body.evaluate((element) => ({
    horizontal: element.scrollWidth - element.clientWidth,
    vertical: element.scrollHeight - element.clientHeight,
  }));
  expect(overflow.horizontal, "无横向滚动").toBeLessThanOrEqual(0);
  expect(overflow.vertical, "375×812 下内容超出一屏，需要纵向滚动").toBeGreaterThan(0);

  const remaining = await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollHeight - element.clientHeight - element.scrollTop;
  });
  expect(remaining, "已滚到底").toBeLessThanOrEqual(1);
  await expect(page.getByTestId("background-fill-notifications-toggle")).toBeInViewport();
});
