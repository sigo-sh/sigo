import {
  buildInitialTrades,
  buildTradeUpdate,
  toTradesFrame,
} from "../differential/recent-trades/recentTradesFixture";
import {
  buildExpectedRecentTrades,
  extractHyperliquidRecentTrades,
  extractSiglaRecentTrades,
  openHyperliquidTrades,
  openSiglaTrades,
} from "../differential/recent-trades/recentTradesSnapshot";
import { expect, test } from "../fixtures/differential";

/**
 * 场景：Sigla 与官方 testnet 壳消费相同 BTC trades 批次与后续单笔更新。
 * 前置：两端 locale/timezone/时钟固定，动态 HL 请求全部被差分夹具接管。
 * 操作：打开 Trades tab，依次推送 12 笔混合方向快照与 1 笔更新。
 * 断言：最新优先顺序、Price、Size、Time、买卖方向分别命中夹具真值并两端一致。
 * 安全：不触发登录、授权或任何 /exchange 写请求。
 */
test("@differential Trades 列表首批与更新和 Hyperliquid 官方一致", async ({
  page,
  siglaAdapter,
  referencePage,
  referenceAdapter,
  officialTradeUrl,
}) => {
  await Promise.all([
    page.goto("/en-US/trade/BTC", { waitUntil: "domcontentloaded" }),
    referencePage.goto(officialTradeUrl, { waitUntil: "domcontentloaded", timeout: 90_000 }),
  ]);
  await Promise.all([openSiglaTrades(page), openHyperliquidTrades(referencePage)]);

  const initial = buildInitialTrades();
  const initialFrame = toTradesFrame(initial);
  siglaAdapter.hlMock.emitWs("trades", initialFrame);
  referenceAdapter.fixture.emitWs("trades", initialFrame);
  const expectedInitial = buildExpectedRecentTrades(initial);

  await expect.poll(async () => extractSiglaRecentTrades(page)).toEqual(expectedInitial);
  await expect
    .poll(async () => extractHyperliquidRecentTrades(referencePage))
    .toEqual(expectedInitial);

  const update = buildTradeUpdate();
  const updateFrame = toTradesFrame([update]);
  siglaAdapter.hlMock.emitWs("trades", updateFrame);
  referenceAdapter.fixture.emitWs("trades", updateFrame);
  const expectedUpdated = buildExpectedRecentTrades([update], expectedInitial);

  await expect.poll(async () => extractSiglaRecentTrades(page)).toEqual(expectedUpdated);
  await expect
    .poll(async () => extractHyperliquidRecentTrades(referencePage))
    .toEqual(expectedUpdated);
});
