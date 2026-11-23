import type { Page } from "@playwright/test";

import type { TradeFixtureRow } from "../differential/recent-trades/recentTradesFixture";
import { expect, test } from "../fixtures/test";

/**
 * 背景：同毫秒 tid 是哈希，不能决定行序或最新成交价。
 * 前置：密闭行情 fixture 延迟 REST seed，WS 先到，tid 非单调。
 * 动作：放行迟到 seed，再推同毫秒新成交与旧帧回放。
 * 断言：行序按撮合序逆序，最后成交价/方向正确，回放不搬动旧行。
 * 清理：finally 放行 seed；页面与网络 mock 由 fixture 回收，不触发交易写路径。
 */
const FIRST: TradeFixtureRow = {
  coin: "BTC",
  side: "B",
  px: "64410",
  sz: "0.00010",
  hash: `0x${"1".repeat(64)}`,
  time: 1_785_024_240_000,
  tid: 757462,
};
const SECOND: TradeFixtureRow = { ...FIRST, px: "64420", tid: 415625 };
const THIRD: TradeFixtureRow = { ...FIRST, px: "64405", tid: 295490 };

test.use({
  hlMock: {
    info: { recentTrades: [SECOND, FIRST] },
    ws: { trades: { channel: "trades", data: [] } },
  },
});

async function holdSeed(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/hyperliquid(-testnet)?\.xyz\/info$/, async (route) => {
    const body: unknown = route.request().postDataJSON();
    if (
      typeof body === "object" &&
      body !== null &&
      "type" in body &&
      body.type === "recentTrades"
    ) {
      await gate;
    }
    await route.fallback();
  });
  return release;
}

test("WS 先到、迟到 REST 与跨帧回放不改最后撮合", async ({ page, hlMockHandle }) => {
  const releaseSeed = await holdSeed(page);
  try {
    await page.goto("/en-US/trade/BTC", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Trades" }).click();
    await expect.poll(() => hlMockHandle.wsSubscriberCount("trades")).toBeGreaterThan(0);
    const prices = page.getByTestId("recent-trade-row").locator("td:first-child");
    hlMockHandle.emitWs("trades", { channel: "trades", data: [FIRST, SECOND] });
    await expect(prices).toHaveText(["64,420", "64,410"]);

    const seedResponse = page.waitForResponse((response) => {
      const isInfo = response.url().endsWith("/info");
      const body: unknown = isInfo && response.request().postDataJSON();
      return (
        isInfo &&
        typeof body === "object" &&
        body !== null &&
        "type" in body &&
        body.type === "recentTrades"
      );
    });
    releaseSeed();
    await seedResponse;
    hlMockHandle.emitWs("trades", { channel: "trades", data: [FIRST, SECOND, THIRD] });
    await expect(prices).toHaveText(["64,405", "64,420", "64,410"]);
    const framesBeforeReplay: number = await page.evaluate("window.__hlTap.stats()['trades:BTC']");
    hlMockHandle.emitWs("trades", { channel: "trades", data: [FIRST, SECOND] });
    await page.waitForFunction(
      "(expected) => window.__hlTap?.stats()['trades:BTC'] === expected",
      framesBeforeReplay + 1,
    );
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await expect(prices).toHaveText(["64,405", "64,420", "64,410"]);
    await expect(page.getByTestId("market-last-price")).toHaveText("64,405");
    await expect(page.getByTestId("market-last-price")).toHaveAttribute("data-direction", "down");
  } finally {
    releaseSeed();
  }
});
