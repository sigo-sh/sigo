import {
  buildUpdatedOrderBookFixture,
  loadOrderBookFixture,
  toHyperliquidL2Frame,
  toHyperliquidL2HeartbeatFrame,
  toSiglaL2Frame,
  toSiglaL2UpdateFrame,
} from "../differential/order-book/orderBookFixture";
import {
  buildExpectedOrderBookSnapshot,
  extractHyperliquidOrderBookSnapshot,
  extractSiglaOrderBookSnapshot,
} from "../differential/order-book/orderBookSnapshot";
import { expect, test } from "../fixtures/differential";

/**
 * 场景：本地 Sigla 与官方 testnet 壳消费同一份冻结 BTC L2 后，对比 top 10、累计量与 spread。
 * 前置：两端所有动态 HL 请求均被差分 fixture 接管，视口、locale、时钟固定。
 * 操作：读取首帧，再向两端各推送同一份完整盘口更新。
 * 断言：首帧和更新帧都分别命中 fixture 真值，且双方语义快照完全一致。
 * 安全：只加载官方静态壳；不访问真实 /info、/exchange 或 WS。
 */
test("@differential Order Book 首帧与更新和 Hyperliquid 官方一致", async ({
  page,
  siglaAdapter,
  referencePage,
  referenceAdapter,
  officialTradeUrl,
}, testInfo) => {
  test.fixme(
    true,
    "REFERENCE_FIXTURE_GAP: 官方 Order Book 还依赖私有压缩 fastAssetCtxs；未录制该输入前不能把空表伪装成 parity 通过",
  );

  await Promise.all([
    page.goto("/en-US/trade/BTC", { waitUntil: "domcontentloaded" }),
    referencePage.goto(officialTradeUrl, { waitUntil: "domcontentloaded", timeout: 90_000 }),
  ]);

  const initialFixture = loadOrderBookFixture();
  await expect.poll(() => siglaAdapter.hlMock.wsSubscriberCount("l2")).toBeGreaterThan(0);
  await expect.poll(() => referenceAdapter.fixture.wsSubscriberCount("l2")).toBeGreaterThan(0);
  siglaAdapter.hlMock.emitWs("l2", toSiglaL2Frame(initialFixture));
  referenceAdapter.fixture.emitWs("l2", toHyperliquidL2Frame(initialFixture));
  referenceAdapter.fixture.emitWs("l2", toHyperliquidL2HeartbeatFrame(initialFixture));
  const expectedInitial = buildExpectedOrderBookSnapshot(initialFixture);
  const [siglaInitial, hyperliquidInitial] = await Promise.all([
    extractSiglaOrderBookSnapshot(page),
    extractHyperliquidOrderBookSnapshot(referencePage),
  ]);

  expect(siglaInitial).toEqual(expectedInitial);
  expect(hyperliquidInitial).toEqual(expectedInitial);
  expect(siglaInitial).toEqual(hyperliquidInitial);

  const updatedFixture = buildUpdatedOrderBookFixture(initialFixture);
  siglaAdapter.hlMock.emitWs("l2", toSiglaL2UpdateFrame(updatedFixture));
  referenceAdapter.fixture.emitWs("l2", toHyperliquidL2Frame(updatedFixture));
  referenceAdapter.fixture.emitWs("l2", toHyperliquidL2HeartbeatFrame(updatedFixture));
  const expectedUpdated = buildExpectedOrderBookSnapshot(updatedFixture);

  await expect.poll(async () => extractSiglaOrderBookSnapshot(page)).toEqual(expectedUpdated);
  await expect
    .poll(async () => extractHyperliquidOrderBookSnapshot(referencePage))
    .toEqual(expectedUpdated);

  await testInfo.attach("order-book-parity.json", {
    body: JSON.stringify({ initial: expectedInitial, updated: expectedUpdated }, null, 2),
    contentType: "application/json",
  });
});
