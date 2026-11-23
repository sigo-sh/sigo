import { expect, test } from "../fixtures/test";

/**
 * 场景：ETH 盘口与成交先到，当前 assetCtx mid 迟到。
 * 前置：密闭网提供 L2、Trades 与 allMids；assetCtx 的 mid=null。
 * 动作：打开 Trades，推入当前 mid，再查看盘口与 compact 成交。
 * 断言：精度未就绪时无数值；首个非空价格帧与稳态均为一位小数。
 * 安全/清理：只观察行情，fixture 回收网络与页面，不触发交易写路径。
 */
const TRADE = {
  coin: "ETH",
  side: "B",
  px: "2620.1",
  sz: "0.5",
  hash: `0x${"1".repeat(64)}`,
  time: 1_785_024_240_000,
  tid: 757462,
};
const CTX = {
  midPx: null,
  markPx: "2620.1",
  oraclePx: "2620.1",
  prevDayPx: "2620",
  funding: "0",
  openInterest: "1",
  dayNtlVlm: "1",
  premium: "0",
  impactPxs: ["2620", "2620.1"],
};

test.use({
  viewport: { width: 1716, height: 873 },
  hlMock: {
    info: { recentTrades: [TRADE] },
    ws: {
      activeAssetCtx: { channel: "activeAssetCtx", data: { coin: "ETH", ctx: CTX } },
      allMids: { channel: "allMids", data: { mids: { ETH: "2620.05" } } },
      trades: { channel: "trades", data: [TRADE] },
      l2: {
        channel: "l2",
        data: {
          s: {
            coin: "ETH",
            time: 1,
            levels: [[{ px: "2620", sz: "2", n: 1 }], [{ px: "2630", sz: "3", n: 1 }]],
          },
        },
      },
    },
  },
});

test("盘口与成交等待同源精度，首个非空帧不跳小数位", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/ETH");
  await expect(page.getByTestId("grouping-select")).toBeEnabled();
  const bookPrices = page.getByTestId("order-book-price");
  await expect(bookPrices).toHaveCount(0);
  await page.getByTestId("tab-trades").click();
  await page.waitForFunction("window.__hlTap?.stats()['trades:ETH'] > 0");
  const tradePrices = page.getByTestId("recent-trade-row").locator("td:first-child");
  await expect(tradePrices).toHaveCount(0);
  await expect(page.getByTestId("recent-trades-empty")).toHaveAttribute("role", "status");

  // 记录真实 DOM 的第一帧，避免只等最终正确文本而漏掉中途回退精度。
  await page.evaluate(`(() => {
    window.__coldPriceFrames = [];
    new MutationObserver(() => {
      window.__coldPriceFrames.push({
        book: [...document.querySelectorAll('[data-testid="order-book-price"]')].map(n => n.textContent),
        trades: [...document.querySelectorAll('[data-testid="recent-trade-row"] td:first-child')].map(n => n.textContent),
      });
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  })()`);
  hlMockHandle.emitWs("activeAssetCtx", {
    channel: "activeAssetCtx",
    data: { coin: "ETH", ctx: { ...CTX, midPx: "2620.05" } },
  });
  await expect(tradePrices).toHaveCount(1);
  await expect(tradePrices).toHaveText(["2,620.1"]);
  await page.getByTestId("tab-orderbook").click();
  await expect(bookPrices).toHaveCount(2);
  await expect(bookPrices).toHaveText(["2,630.0", "2,620.0"]);
  const frames: Array<{ book: string[]; trades: string[] }> = await page.evaluate(
    "window.__coldPriceFrames",
  );
  const firstTrades = frames.find((frame) => frame.trades.length > 0);
  const firstBook = frames.find((frame) => frame.book.length > 0);
  expect(firstTrades?.trades).toEqual(["2,620.1"]);
  expect(firstBook?.book).toEqual(["2,630.0", "2,620.0"]);
  expect(frames.flatMap((frame) => frame.trades)).not.toContain("2,620.10");
  expect(frames.flatMap((frame) => frame.book)).not.toContain("2,620.00");

  await page.setViewportSize({ width: 1000, height: 1170 });
  await page.getByTestId("compact-tab-trades").click();
  hlMockHandle.emitWs("activeAssetCtx", {
    channel: "activeAssetCtx",
    data: { coin: "ETH", ctx: CTX },
  });
  await expect(tradePrices).toHaveCount(0);
  hlMockHandle.emitWs("activeAssetCtx", {
    channel: "activeAssetCtx",
    data: { coin: "ETH", ctx: { ...CTX, midPx: "2620.05" } },
  });
  await expect(tradePrices).toHaveCount(1);
  await expect(tradePrices).toHaveText(["2,620.1"]);
});
