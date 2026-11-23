import { buildInitialTrades } from "../differential/recent-trades/recentTradesFixture";
import { expect, test } from "../fixtures/test";

/**
 * 场景：冷启动期间 trades WS 尚未产出首帧，但 `/info recentTrades` 可用。
 * 断言：切到 Trades 后由历史快照播种 rows，不停在 loading 或静默空白。
 * 安全：只读 `/info` fixture，不触发账户或 `/exchange` 写路径。
 */
// 只压住 trades 首帧：整条 WS 断开（abortWs）连 activeAssetCtx 的 mid 也到不了，成交表按精度门
// （SIGLA-1169）一直停在 Loading，测的就不再是「播种」了。
test.use({
  hlMock: { info: { recentTrades: [...buildInitialTrades()].reverse() }, muteWs: ["trades"] },
});

test("Recent Trades 在 WS 首帧前由历史快照播种", async ({ page }) => {
  await page.goto("/en-US/trade/BTC", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Trades" }).click();

  await expect(page.getByTestId("recent-trade-row")).toHaveCount(12);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
