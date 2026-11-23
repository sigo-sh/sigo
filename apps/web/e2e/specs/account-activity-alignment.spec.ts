import type { Locator } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

const positionScenario = scenarios.accountWithPositions();

test.use({
  hlMock: {
    info: {
      clearinghouseState: positionScenario.info,
      frontendOpenOrders: scenarios.accountWithOrders(),
    },
    ...(positionScenario.ws ? { ws: { clearinghouseState: positionScenario.ws } } : {}),
  },
});

const ACTIVITY_TAB_TEST_IDS = [
  "tab-balances",
  "tab-positions",
  "tab-outcomes",
  "tab-orders",
  "tab-twap",
  "tab-chase",
  "tab-trade-history",
  "tab-funding-history",
  "tab-order-history",
] as const;

const VIEWPORTS = [
  { name: "wide desktop", width: 1904, height: 1100 },
  { name: "narrow desktop", width: 1024, height: 900 },
  { name: "mobile", width: 390, height: 844 },
] as const;

async function horizontalContentStart(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    if (element.getAttribute("data-account-activity-align") === "table" && innerWidth >= 768) {
      const firstHeader = element.querySelector("thead tr > :first-child");
      if (!firstHeader) throw new Error("Account Activity table is missing its first header cell");
      return (
        firstHeader.getBoundingClientRect().left +
        Number.parseFloat(getComputedStyle(firstHeader).paddingLeft)
      );
    }

    return (
      element.getBoundingClientRect().left +
      Number.parseFloat(getComputedStyle(element).paddingLeft)
    );
  });
}

/**
 * 场景：交易页账户活动的九个 Tab 共用同一条响应式内容基线。
 * 前置：确定性 recording 提供已登录账户、持仓及挂单数据。
 * 动作：分别以宽桌面、窄桌面和移动视口打开 ETH 交易页并切换九个 Tab。
 * 断言：每个 Tab 的主要内容与 Tab List 的 12px 内容起点误差不超过 1px；Balances 的
 *       Asset 标题直接对齐首个 Tab，移动表格不越过活动面板右边界。
 * 安全/清理：密闭网只读，无真实写入。
 */
test("九个 Tab 在桌面与移动端共用左侧内容基线", async ({ page }) => {
  test.setTimeout(180_000);

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto("/en-US/trade/ETH");

    const tabList = page.getByTestId("account-activity-tab-list");
    await expect(tabList).toBeVisible();
    const expectedLeft = await horizontalContentStart(tabList);

    await page.getByTestId("tab-balances").click();
    const assetTitle = page
      .getByTestId("bottom-tabs-content")
      .locator(
        viewport.width >= 768
          ? '[data-testid="sort-asset"]'
          : '[role="tabpanel"][data-state="active"] dt',
      )
      .first();
    await expect(assetTitle).toBeVisible();
    const assetTitleBox = await assetTitle.boundingBox();
    expect(assetTitleBox).not.toBeNull();
    expect(
      Math.abs(assetTitleBox!.x - expectedLeft),
      `${viewport.name} Balances Asset title should share the Tab baseline`,
    ).toBeLessThanOrEqual(1);

    for (const testId of ACTIVITY_TAB_TEST_IDS) {
      const tab = page.getByTestId(testId);
      await tab.click();
      const panelId = await tab.getAttribute("aria-controls");
      expect(panelId).not.toBeNull();
      const panel = page.locator(`[id="${panelId}"]`);
      const content = panel.locator("[data-account-activity-align]").first();
      await expect(content).toBeVisible({ timeout: 30_000 });
      expect(
        Math.abs((await horizontalContentStart(content)) - expectedLeft),
        `${viewport.name} ${testId} should share the Tab baseline`,
      ).toBeLessThanOrEqual(1);
    }
  }
});

test("移动端账户活动表格不越过面板右边界", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/en-US/trade/ETH");
  await page.getByTestId("tab-balances").click();

  const activePanel = page
    .getByTestId("bottom-tabs-content")
    .locator(':scope > [role="tabpanel"][data-state="active"]');
  const [panelBox, listBox] = await Promise.all([
    activePanel.boundingBox(),
    activePanel.locator("dl").first().boundingBox(),
  ]);
  expect(panelBox).not.toBeNull();
  expect(listBox).not.toBeNull();
  expect(
    listBox!.x + listBox!.width,
    "mobile Account Activity table should stay inside the panel",
  ).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1);
});
