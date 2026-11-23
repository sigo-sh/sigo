import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../fixtures/prediction";

/**
 * 场景：prediction 全部 facet browse surface 的响应式导航。
 * 前置：确定性 prediction surface fixtures。
 * 动作：在 375px 访问 generic/game/crypto/weather，并跨 767/768px 断点切换。
 * 断言：compact rail / desktop sidebar 互斥；主页面不横滚；深链 active 可见；More 保持树与分组并在导航后关闭。
 * 安全/清理：只读导航，无外部写入、无需清理。
 */

async function expectNoPageOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    pageClientWidth: document.documentElement.clientWidth,
    pageScrollWidth: document.documentElement.scrollWidth,
    mainClientWidth: document.querySelector("main")?.clientWidth ?? -1,
    mainScrollWidth: document.querySelector("main")?.scrollWidth ?? -1,
  }));

  expect(metrics.pageScrollWidth).toBe(metrics.pageClientWidth);
  expect(metrics.mainScrollWidth).toBe(metrics.mainClientWidth);
}

async function expectInside(scroller: Locator, item: Locator): Promise<void> {
  const scrollBox = (await scroller.boundingBox())!;
  const itemBox = (await item.boundingBox())!;
  expect(itemBox.x).toBeGreaterThanOrEqual(scrollBox.x);
  expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(scrollBox.x + scrollBox.width);
}

test.describe("prediction compact facet rail", () => {
  test.use({ viewport: { width: 375, height: 900 } });

  test("375px 四类共享 surface 都让主栏吃满可用宽度且页面不横滚", async ({ page }) => {
    const surfaces = [
      { path: "tech", prefix: "tech", content: page.getByTestId("prediction-card").first() },
      { path: "sports", prefix: "sports", content: page.getByTestId("game-row-card").first() },
      { path: "crypto", prefix: "crypto", content: page.getByTestId("prediction-card").first() },
      { path: "weather", prefix: "weather", content: page.getByTestId("prediction-card").first() },
    ] as const;

    for (const surface of surfaces) {
      await page.goto(`/en-US/prediction/${surface.path}`);
      await expect(surface.content).toBeVisible();
      await expect(page.getByTestId(`${surface.prefix}-facet-rail`)).toBeVisible();
      await expect(page.getByTestId(`${surface.prefix}-facet-sidebar`)).toBeHidden();
      await expectNoPageOverflow(page);

      const surfaceBox = (await page.getByTestId(`${surface.prefix}-surface`).boundingBox())!;
      const contentBox = (await surface.content.boundingBox())!;
      expect(contentBox.width).toBeLessThanOrEqual(surfaceBox.width);
    }
  });

  test("767/768px 恰在 md 断点切换 rail 与 desktop sidebar", async ({ page }) => {
    await page.goto("/en-US/prediction/tech");
    await expect(page.getByTestId("prediction-card").first()).toBeVisible();

    await page.setViewportSize({ width: 767, height: 900 });
    await expect(page.getByTestId("tech-facet-rail")).toBeVisible();
    await expect(page.getByTestId("tech-facet-sidebar")).toBeHidden();

    await page.setViewportSize({ width: 768, height: 900 });
    await expect(page.getByTestId("tech-facet-rail")).toBeHidden();
    await expect(page.getByTestId("tech-facet-sidebar")).toBeVisible();
  });

  test("weather 隐藏 active 提升可见，More 保留子层且选中链接后关闭", async ({ page }) => {
    await page.goto("/en-US/prediction/weather/hurricanes");
    // Hurricanes 夹具为空；导航可用性不依赖该分类恰好存在市场。
    await expect(page.getByTestId("weather-facet-rail")).toBeVisible();

    const active = page.getByTestId("weather-facet-rail-hurricanes");
    await expect(active).toHaveAttribute("aria-current", "page");
    await expectInside(page.getByTestId("weather-facet-rail-scroll"), active);

    await page.getByTestId("weather-facet-more").click();
    await expect(page.getByTestId("weather-facet-menu-high-temperature")).toBeVisible();
    await expect(page.getByTestId("weather-facet-menu-low-temperature")).toBeVisible();
    await page.getByTestId("weather-facet-menu-earthquakes").click();

    await expect(page).toHaveURL(/\/prediction\/weather\/earthquakes$/);
    await expect(page.getByTestId("weather-facet-menu")).toHaveCount(0);
  });

  test("crypto More 保持 cadence / coin / board 三组顺序", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto");
    await expect(page.getByTestId("prediction-card").first()).toBeVisible();
    await page.getByTestId("crypto-facet-more").click();

    const menu = page.getByTestId("crypto-facet-menu");
    await expect(menu).toBeVisible();
    await expect(menu.locator('[data-slot="dropdown-menu-separator"]')).toHaveCount(2);
    const menuItemTestIds = await menu
      .getByRole("menuitem")
      .evaluateAll((items) => items.map((item) => item.getAttribute("data-testid")));
    expect(menuItemTestIds).toEqual([
      "crypto-facet-menu-daily",
      "crypto-facet-menu-weekly",
      "crypto-facet-menu-monthly",
      "crypto-facet-menu-yearly",
      "crypto-facet-menu-bitcoin",
      "crypto-facet-menu-ethereum",
      "crypto-facet-menu-solana",
      "crypto-facet-menu-xrp",
      "crypto-facet-menu-dogecoin",
      "crypto-facet-menu-bnb",
      "crypto-facet-menu-microstrategy",
      "crypto-facet-menu-pre-market",
    ]);
  });
});
