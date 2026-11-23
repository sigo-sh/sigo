import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 回归（ADR-0050 发现的 prod bug）：真实持仓（全仓 `liquidationPx=null`）曾让 TradingView
 * overlay `createPositionLine/createOrderLine(null)` 崩溃，经 app-root ErrorBoundary 连累整页白屏。
 * 修复 = applyOverlays 无效价守卫。本 spec 注入含持仓的真实账户，证交易页正常渲染不白屏。
 *
 * 第二条（SIGLA-82）盯的是**另一族**崩法：价合法，但主 series 零 bar 时 vendor 自己抛
 * "Value is null"（`ensureNotNull(bars().last())`）。零 bar 在生产是真会发生的态——新上市
 * coin、`getBars` 回 `noData`、数据未达。三道防线（等 onDataLoaded / applier 吞并重试 /
 * 图表局部 ErrorBoundary）任何一道退回去，这条都会红。
 */
const account = scenarios.accountWithPositions();

test.describe("持仓线绘制", () => {
  test.use({
    hlMock: {
      info: { clearinghouseState: account.info },
      ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
    },
  });

  test("持仓(全仓 liquidationPx=null)不再让图表崩溃白屏", async ({ page }) => {
    // 录制的持仓是 ETH——导航到该 coin，持仓线（含 null 强平价）才会绘制
    await page.goto("/en-US/trade/ETH");

    await expect(page.getByTestId("create-order-panel")).toBeVisible();
    await expect(page.getByTestId("market-header")).toBeVisible();
    // 页面非白屏：有实际内容
    expect(await page.evaluate(() => document.body.innerText.length)).toBeGreaterThan(200);
  });
});

test.describe("持仓线绘制（图表零 bar）", () => {
  test.use({
    hlMock: {
      info: {
        clearinghouseState: account.info,
        // 零 bar：等价于新上市 coin / getBars 回 noData / 数据还没到。
        candleSnapshot: [],
      },
      ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
    },
  });

  test("零 bar + 当前 coin 有持仓：不崩整页、不外泄 Value is null", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });

    await page.goto("/en-US/trade/ETH");

    // 排序锚点不是「睡几秒」，是**图表就绪**这件真事：加载占位消失 = onChartReady 已发，
    // 而建线就发生在同一次 commit 的 passive effect 里——修复退回去时崩必然已经落地。
    const chart = page.getByTestId("trading-view-chart");
    await expect(chart).toBeVisible({ timeout: 60_000 });
    await expect(chart.locator("iframe")).toBeAttached({ timeout: 60_000 });
    await expect(page.getByTestId("chart-loading")).toHaveCount(0, { timeout: 60_000 });

    await expect(page.getByText("Something went wrong")).toBeHidden();
    await expect(page.getByTestId("create-order-panel")).toBeVisible();
    expect(consoleErrors.filter((e) => e.includes("Value is null"))).toEqual([]);
  });
});
