import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：桌面盘口版式切换保持档位可见、TradingView 常驻与行情头相邻项不重叠。
 * 前置：确定性 ETH 行情与空账户。
 * 动作：切换 Tab / Stacked / Large，并改变视口高度与宽度。
 * 断言：档位不被裁切、不撑高 surface；Large 的杠杆徽标位于 Mark 前，尾部资金费率可横滚查看。
 * 安全/清理：仅操作密闭网内的布局与视口，不签名、不创建订单。
 */

test.use({
  hlMock: {
    ws: {
      trades: {
        channel: "trades",
        data: [
          {
            coin: "ETH",
            side: "B",
            px: "2400",
            sz: "1",
            hash: `0x${"1".padStart(64, "0")}`,
            time: 1,
            tid: 1,
          },
        ],
      },
    },
  },
});

type MarketPanelLayout = "tab" | "stacked" | "large";

async function selectMarketPanelLayout(page: Page, layout: MarketPanelLayout): Promise<void> {
  await page.getByTestId("market-panel-layout-menu").click();
  await page.getByTestId(`market-panel-layout-${layout}`).click();
}

/** 行情槽自身不许溢出：数出越出面板边界（= 被裁切）与完整可见的行数。 */
async function countRows(
  page: Page,
  rowTestId: string,
): Promise<{ outside: number; inside: number }> {
  return page.getByTestId("trade-market-panel").evaluate((panel, testId) => {
    const panelRect = panel.getBoundingClientRect();
    const rows = [...panel.querySelectorAll(`[data-testid="${testId}"]`)].map((row) =>
      row.getBoundingClientRect(),
    );
    return {
      outside: rows.filter(
        (row) => row.top < panelRect.top - 0.5 || row.bottom > panelRect.bottom + 0.5,
      ).length,
      inside: rows.filter(
        (row) => row.top >= panelRect.top - 0.5 && row.bottom <= panelRect.bottom + 0.5,
      ).length,
    };
  }, rowTestId);
}

/** 单侧档位行——用来断言 ask / bid 收放对称。 */
function sideRows(page: Page, side: "ask" | "bid") {
  return page.locator(
    `[data-testid="order-book-list"][data-side="${side}"] [data-testid="order-book-row"]`,
  );
}

/** 交易 surface 滚动容器的溢出量——版式切换不得让它相对 Tab 基线继续增长。 */
async function readSurfaceOverflow(page: Page): Promise<number> {
  return page.getByTestId("trade-market-panel").evaluate((panel) => {
    for (let node = panel.parentElement; node !== null; node = node.parentElement) {
      if (getComputedStyle(node).overflowY === "auto") {
        return Math.max(0, node.scrollHeight - node.clientHeight);
      }
    }
    const root = document.documentElement;
    return Math.max(0, root.scrollHeight - root.clientHeight);
  });
}

/**
 * 场景：桌面三档版式都受行情槽高度约束，档位完整可见且不撑高 surface。
 * 前置：1904×1067 确定性 ETH 行情，默认 Tab 布局。
 * 动作：依次切换 Tab / Stacked / Large，并在 800/1067/1400 高度下逐档取溢出量。
 * 断言：默认首行高度下 Tab 与 Large 11+11 全在面板内、Stacked 7+7 且 Trades 有完整可见的 24.5px 数据行；
 *       Stacked / Large 的 surface 溢出量不超过同高度下的 Tab 基线；图表 host 不 remount。
 * 安全/清理：只切换本地布局与视口，不签名、不访问真实网络、不创建订单。
 */
test("Stacked/Large 保持视口高度契约与常驻 TradingView", async ({ page }) => {
  await page.setViewportSize({ width: 1904, height: 1067 });
  await page.goto("/en-US/trade/ETH");

  const chart = page.getByTestId("trading-view-chart");
  const chartHandle = await chart.elementHandle();
  expect(chartHandle).not.toBeNull();

  await expect(page.getByTestId("order-book-row")).toHaveCount(22);
  await expect.poll(async () => (await countRows(page, "order-book-row")).outside).toBe(0);

  await selectMarketPanelLayout(page, "stacked");
  await expect(page.getByTestId("order-book-row")).toHaveCount(14);
  // 买卖档对称 + Spread 行唯一且完整在面板内：收放档位不能只砍一侧、也不能把 Spread 挤没。
  await expect(sideRows(page, "ask")).toHaveCount(7);
  await expect(sideRows(page, "bid")).toHaveCount(7);
  await expect(page.getByTestId("order-book-price-bar")).toHaveCount(1);
  await expect.poll(async () => (await countRows(page, "order-book-price-bar")).inside).toBe(1);
  await expect(page.getByTestId("pane-trades")).toBeVisible();
  const firstTradeRow = page.getByTestId("recent-trade-row").first();
  await expect(firstTradeRow).toBeVisible();
  expect((await firstTradeRow.boundingBox())?.height).toBeCloseTo(24.5, 0);
  await expect.poll(async () => (await countRows(page, "order-book-row")).outside).toBe(0);
  await expect
    .poll(async () => (await countRows(page, "recent-trade-row")).inside)
    .toBeGreaterThan(0);

  await selectMarketPanelLayout(page, "large");
  await expect(page.getByTestId("order-book-row")).toHaveCount(22);
  await expect(page.getByTestId("pane-orderbook")).toBeVisible();
  await expect(page.getByTestId("pane-trades")).toBeVisible();
  await expect.poll(async () => (await countRows(page, "order-book-row")).outside).toBe(0);

  const panel = page.getByTestId("trade-market-panel");
  for (const height of [800, 1067, 1400]) {
    await page.setViewportSize({ width: 1904, height });

    // Tab 档数跟档位区高度走，不跟视口走。本段只改视口，chartHeight 仍是默认 675（ORDER_BOOK_PANEL_MIN_HEIGHT），
    // 档位区刚好 11+11 且不被裁切——作为 Stacked / Large 的溢出基线。
    await selectMarketPanelLayout(page, "tab");
    await expect(page.getByTestId("order-book-row")).toHaveCount(22);
    await expect.poll(async () => (await countRows(page, "order-book-row")).outside).toBe(0);
    const tabOverflow = await readSurfaceOverflow(page);

    for (const [layout, expectedRows] of [
      ["stacked", 14],
      ["large", 22],
    ] as const) {
      await selectMarketPanelLayout(page, layout);
      await expect(page.getByTestId("order-book-row")).toHaveCount(expectedRows);
      await expect.poll(async () => (await countRows(page, "order-book-row")).outside).toBe(0);
      await expect
        .poll(() => panel.evaluate((element) => element.scrollHeight === element.clientHeight))
        .toBe(true);
      await expect.poll(() => readSurfaceOverflow(page)).toBeLessThanOrEqual(tabOverflow);
    }
  }

  expect(await chart.evaluate((current, before) => current === before, chartHandle)).toBe(true);

  const header = page.getByTestId("market-header");
  const leverage = page.getByTestId("market-max-leverage");
  const mark = page.getByTestId("market-mark-price");
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
    { width: 1920, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(leverage).toHaveText(/^\d+x$/);
    await expect(mark).toBeVisible();
    await expect
      .poll(
        async () =>
          (await leverage.evaluate((element) => element.getBoundingClientRect().right)) -
          (await mark.evaluate((element) => element.getBoundingClientRect().left)),
      )
      .toBeLessThanOrEqual(0);
    await header.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
    });
    await expect(page.getByTestId("market-funding-value")).toBeInViewport();
    await header.evaluate((element) => {
      element.scrollLeft = 0;
    });
  }
});
