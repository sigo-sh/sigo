import { expect, test } from "../fixtures/test";

/**
 * 场景：compact 成交先到，当前 assetCtx mid 迟到，两笔成交跨价格量级。
 * 前置：密闭网只提供公开行情，mark/allMids 先到不能替代当前 reference。
 * 动作：打开 Trades，推入 mid，再跨 900/1000/1001px 布局边界。
 * 断言：缺 reference 无价格；首个非空列与宽屏始终共用同一精度。
 * 安全/清理：不触发金融写路径，fixture 回收网络与页面。
 */
const TRADES = [
  {
    coin: "ETH",
    side: "B",
    px: "9999",
    sz: "0.5",
    hash: `0x${"1".repeat(64)}`,
    time: 1_785_024_240_000,
    tid: 757462,
  },
  {
    coin: "ETH",
    side: "A",
    px: "10001",
    sz: "0.3",
    hash: `0x${"2".repeat(64)}`,
    time: 1_785_024_239_999,
    tid: 757463,
  },
];
const CTX = {
  midPx: null,
  markPx: "10000",
  oraclePx: "10000",
  prevDayPx: "10000",
  funding: "0",
  openInterest: "1",
  dayNtlVlm: "1",
  premium: "0",
  impactPxs: ["9999", "10001"],
};
test.use({
  viewport: { width: 1000, height: 873 },
  hlMock: {
    info: { recentTrades: TRADES },
    ws: {
      activeAssetCtx: { channel: "activeAssetCtx", data: { coin: "ETH", ctx: CTX } },
      allMids: { channel: "allMids", data: { mids: { ETH: "10000" } } },
      trades: { channel: "trades", data: TRADES },
    },
  },
});

test("compact 成交首个非空列按 reference 定精度并与宽屏一致", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/ETH");
  await page.getByTestId("compact-tab-trades").click();
  await page.waitForFunction("window.__hlTap?.stats()['trades:ETH'] > 0");
  const prices = page.getByTestId("recent-trade-row").locator("td:first-child");
  await expect(prices).toHaveCount(0);
  await expect(page.getByTestId("recent-trades-empty")).toHaveAttribute("role", "status");
  // 钉住真实 DOM 第一帧，跨量级的旧逐值 formatter 会在首行多补一位。
  await page.evaluate(`(() => {
    window.__tradesPrecisionFrames = [];
    new MutationObserver(() => {
      const prices = [...document.querySelectorAll('[data-testid="recent-trade-row"] td:first-child')].map(n => n.textContent);
      window.__tradesPrecisionFrames.push(prices);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  })()`);
  hlMockHandle.emitWs("activeAssetCtx", {
    channel: "activeAssetCtx",
    data: { coin: "ETH", ctx: { ...CTX, midPx: "10000" } },
  });
  await expect(prices).toHaveCount(2);
  await expect(prices).toHaveText(["9,999", "10,001"]);
  const frames: string[][] = await page.evaluate("window.__tradesPrecisionFrames");
  expect(frames.find((frame) => frame.length > 0)).toEqual(["9,999", "10,001"]);
  expect(frames.flat()).not.toContain("9,999.0");
  await page.setViewportSize({ width: 900, height: 873 });
  await expect(prices).toHaveText(["9,999", "10,001"]);
  await page.setViewportSize({ width: 1001, height: 873 });
  await page.getByTestId("tab-trades").click();
  await expect(prices).toHaveCount(2);
  await expect(prices).toHaveText(["9,999", "10,001"]);
});
