import { expect, test } from "../fixtures/test";
import {
  installStalledTradesFetch,
  retryStalledRecentTrades,
} from "../recent-trades/recentTradesRetry";

/**
 * 背景：宽屏现货最近成交不能在首结果挂起时永久 Loading。
 * 前置：密闭 WS 没有首帧，recentTrades fetch 挂起且忽略取消。
 * 动作：等待十秒截止，放行后点击 Retry。
 * 断言：role=alert 与可访问 Retry；重试仍请求当前 coin，非空成交恢复且 Retry 消失。
 * 清理：fixture 回收页面和 fetch 替身，不改真实身份、不触发 /exchange。
 */
test.use({
  viewport: { width: 1280, height: 900 },
  hlMock: {
    info: {
      recentTrades: [
        {
          coin: "PURR/USDC",
          side: "B",
          px: "5",
          sz: "0.1",
          hash: `0x${"1".repeat(64)}`,
          time: 1_785_024_240_000,
          tid: 757462,
        },
      ],
    },
    ws: { trades: { channel: "trades", data: [] } },
  },
});

test("宽屏现货首结果挂起后可重试恢复当前市场成交", async ({ page }) => {
  await installStalledTradesFetch(page);
  await page.goto("/en-US/trade/PURR/USDC", { waitUntil: "domcontentloaded" });
  await page.getByTestId("tab-trades").click();
  const trades = page.getByTestId("recent-trades");
  const retry = trades.getByTestId("recent-trades-retry");
  await retryStalledRecentTrades(page, "PURR/USDC");
  await expect(trades.getByTestId("recent-trade-row")).toHaveCount(1);
  await expect(trades.getByTestId("recent-trade-row").locator("td:first-child")).toHaveText(
    // 按盘口精度（mid 4.6 → 5 位有效数字 = 4 位小数，SIGLA-1168）印价。
    "5.0000",
  );
  expect(await page.evaluate("window.__recentTradesRetry.requests")).toEqual([
    "PURR/USDC",
    "PURR/USDC",
  ]);
  await expect(retry).toHaveCount(0);
  await expect(trades.getByRole("alert")).toHaveCount(0);
});
