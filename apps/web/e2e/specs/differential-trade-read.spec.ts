import {
  buildExpectedSnapshot,
  extractHyperliquidSnapshot,
  extractSiglaSnapshot,
} from "../differential/paritySnapshot";
import { expect, test } from "../fixtures/differential";

/**
 * 场景：Sigla 与 Hyperliquid 官方壳消费同一份 BTC 行情 fixture。
 * 前置：双方 `/info` 与 WS 都由 reference fixture 接管，官方壳仅加载静态资源。
 * 动作：同时打开双方 BTC 交易页并提取归一化行情快照。
 * 断言：双方展示分别匹配 canonical snapshot，且彼此完全一致。
 * 安全/清理：无真实动态请求和写入，差分 fixture 在 teardown 校验网络出逃。
 */
test("@differential BTC Perps 行情条与 Hyperliquid 官方展示一致", async ({
  page,
  referencePage,
  officialTradeUrl,
  canonicalSnapshot,
}, testInfo) => {
  await Promise.all([
    page.goto("/en-US/trade/BTC", { waitUntil: "domcontentloaded" }),
    referencePage.goto(officialTradeUrl, { waitUntil: "domcontentloaded", timeout: 90_000 }),
  ]);

  const [sigla, hyperliquid] = await Promise.all([
    extractSiglaSnapshot(page),
    extractHyperliquidSnapshot(referencePage),
  ]);
  const expected = buildExpectedSnapshot(canonicalSnapshot);

  await Promise.all([
    testInfo.attach("sigla.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    }),
    testInfo.attach("hyperliquid.png", {
      body: await referencePage.screenshot({ fullPage: true }),
      contentType: "image/png",
    }),
    testInfo.attach("parity.json", {
      body: JSON.stringify({ fixture: canonicalSnapshot, expected, sigla, hyperliquid }, null, 2),
      contentType: "application/json",
    }),
  ]);

  expect(sigla).toEqual(expected);
  expect(hyperliquid).toEqual(expected);
  expect(sigla).toEqual(hyperliquid);
});
