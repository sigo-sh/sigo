import { expect, test } from "../fixtures/test";
import { acknowledgeHip3Disclaimer } from "../helpers";

/**
 * 场景：HIP-3 ez:ETH 的盘口与成交只展示 ETH 数量单位，保留 EZSUSD quote。
 * 前置：密闭网提供完整 dex:coin 的 meta、两侧 L2、成交和当前 mid。
 * 动作：查看单位选项、quote 列、累计 tooltip、盘口 Trades，再切 compact 两面。
 * 断言：所有 base 标签均为 ETH；行情真实非空，quote 仍为 EZSUSD，URL 保留 ez:ETH。
 * 安全/清理：不提交交易；fixture 销毁页面、网络与本地展示偏好。
 */
const TRADE = {
  coin: "ez:ETH",
  side: "B",
  px: "1968.4",
  sz: "0.5",
  hash: `0x${"1".repeat(64)}`,
  time: 1_785_024_240_000,
  tid: 757462,
};

test.use({
  viewport: { width: 1716, height: 873 },
  hlMock: {
    info: {
      perpDexs: [null, { name: "ez" }],
      allPerpMetas: [
        {
          universe: [{ name: "ETH", szDecimals: 4, maxLeverage: 25, marginTableId: 25 }],
          marginTables: [],
          collateralToken: 0,
        },
        {
          universe: [{ name: "ez:ETH", szDecimals: 4, maxLeverage: 20, marginTableId: 20 }],
          marginTables: [],
          collateralToken: 1,
        },
      ],
      spotMetaAndAssetCtxs: [
        {
          universe: [],
          tokens: [
            {
              name: "USDC",
              index: 0,
              szDecimals: 8,
              weiDecimals: 8,
              tokenId: "0x1",
              isCanonical: true,
              evmContract: null,
              fullName: null,
            },
            {
              name: "EZSUSD",
              index: 1,
              szDecimals: 8,
              weiDecimals: 8,
              tokenId: "0x2",
              isCanonical: true,
              evmContract: null,
              fullName: null,
            },
          ],
        },
        [],
      ],
      recentTrades: [TRADE],
    },
    ws: {
      activeAssetCtx: {
        channel: "activeAssetCtx",
        data: {
          coin: "ez:ETH",
          ctx: {
            midPx: "1968.45",
            markPx: "1968.4",
            oraclePx: "1968.4",
            prevDayPx: "1968",
            funding: "0",
            openInterest: "1",
            dayNtlVlm: "1",
            premium: "0",
            impactPxs: ["1968.4", "1968.5"],
          },
        },
      },
      trades: { channel: "trades", data: [TRADE] },
      l2: {
        channel: "l2",
        data: {
          s: {
            coin: "ez:ETH",
            time: 1,
            levels: [[{ px: "1968.4", sz: "2", n: 1 }], [{ px: "1968.5", sz: "3", n: 1 }]],
          },
        },
      },
    },
  },
});

// 本 spec 只验 HIP-3 行情装配；首访阻断弹窗（SIGLA-1233）预先确认掉。
test.beforeEach(async ({ page }) => {
  await acknowledgeHip3Disclaimer(page);
});

test("HIP-3 盘口、累计详情与两种成交入口使用资产单位", async ({ page }) => {
  let exchangeRequests = 0;
  page.on("request", (request) => {
    if (/\/exchange$/.test(request.url())) exchangeRequests += 1;
  });
  await page.goto("/en-US/trade/ez:ETH");
  const header = page.getByTestId("order-book-header");
  await expect(page.getByTestId("order-book-price")).toHaveCount(2);
  await expect(header).toContainText("Size (ETH)");
  await expect(header).toContainText("Total (ETH)");
  await page.getByTestId("unit-select").click();
  await expect(page.getByRole("option")).toHaveText(["EZSUSD", "ETH"]);
  await page.getByRole("option", { name: "EZSUSD", exact: true }).click();
  await expect(header).toContainText("Size (EZSUSD)");
  await page.getByTestId("unit-select").click();
  await page.getByRole("option", { name: "ETH", exact: true }).click();
  await page.getByTestId("order-book-price").first().hover();
  const tooltip = page.getByTestId("order-book-hover-tooltip");
  await expect(tooltip).toContainText("Total (ETH)");
  await expect(tooltip).toContainText("Total (EZSUSD)");
  await expect(tooltip).not.toContainText("ez:");
  await page.getByTestId("tab-trades").click();
  const trades = page.locator('[data-testid="recent-trades"]:visible');
  await expect(trades.getByTestId("recent-trade-row")).toHaveCount(1);
  await expect(trades.locator("thead")).toContainText("Size (ETH)");
  await page.setViewportSize({ width: 1000, height: 1170 });
  await page.getByTestId("compact-tab-orderbook").click();
  await expect(header).toContainText("Total (ETH)");
  await expect(header).not.toContainText("ez:");
  await expect(page.getByTestId("order-book-price")).toHaveCount(2);
  await page.getByTestId("compact-tab-trades").click();
  await expect(trades.getByTestId("recent-trade-row")).toHaveCount(1);
  await expect(trades.locator("thead")).toContainText("Size (ETH)");
  await expect(page).toHaveURL(/\/trade\/ez:ETH$/);
  expect(exchangeRequests).toBe(0);
});
