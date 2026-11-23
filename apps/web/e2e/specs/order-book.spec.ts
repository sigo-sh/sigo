import {
  buildUpdatedOrderBookFixture,
  loadOrderBookFixture,
  toSiglaL2UpdateFrame,
} from "../differential/order-book/orderBookFixture";
import {
  buildExpectedOrderBookSnapshot,
  extractSiglaOrderBookSnapshot,
} from "../differential/order-book/orderBookSnapshot";
import { expect, test } from "../fixtures/test";

// 盘口可见档数随面板高度走（SIGLA-1779：默认高度随窗口收缩），默认 1280×720 只露 5 档；
// 本 spec 要读满 10 档 / 深处的挂单档，钉一个够高的桌面视口。
test.use({ viewport: { width: 1600, height: 1100 } });

/**
 * 场景：Sigla 消费冻结 BTC L2 snapshot 与后续增量更新。
 * 前置：HL /info、WS、exchange 全由确定性 fixture 接管，网络密闭。
 * 动作：打开 BTC Order Book，确认订阅后推送更新帧。
 * 断言：top 10、累计量、spread 首帧与更新均命中 fixture 真值。
 * 安全/清理：不访问真实网络，不触发任何真实写请求。
 */
test("Order Book 首帧与实时更新符合冻结 L2 真值", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/BTC");
  const initial = loadOrderBookFixture();
  const expectedInitial = buildExpectedOrderBookSnapshot(initial);

  expect(await extractSiglaOrderBookSnapshot(page)).toEqual(expectedInitial);

  const updated = buildUpdatedOrderBookFixture(initial);
  await expect.poll(() => hlMockHandle.wsSubscriberCount("l2")).toBeGreaterThan(0);
  hlMockHandle.emitWs("l2", toSiglaL2UpdateFrame(updated));
  await expect
    .poll(async () => extractSiglaOrderBookSnapshot(page))
    .toEqual(buildExpectedOrderBookSnapshot(updated));
});
