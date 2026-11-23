import {
  buildStaleIntervalProbe,
  buildUpdatedCandle,
  loadLatestRecordedCandle,
  toCandleFrame,
} from "../differential/kline/klineFixture";
import {
  buildExpectedKlineSnapshot,
  extractKlineSnapshot,
  switchKlineInterval,
} from "../differential/kline/klineSnapshot";
import { expect, test } from "../fixtures/differential";

/**
 * 场景：Sigla 与官方 testnet 壳消费同一份冻结 1h/15m OHLCV，并接收 15m 实时更新。
 * 前置：时钟固定在录制窗口内；HTTP candleSnapshot 与 WS candle 都由差分夹具接管。
 * 操作：校验默认 1h，切到 15m，推送旧 1h 探针，再推送 15m 更新。
 * 断言：OHLCV/周期命中夹具真值；切周期后旧周期帧不能污染；更新帧两端一致。
 * 安全：官方页面只加载静态壳，不触发 /exchange。
 */
test("@differential K 线 OHLCV、周期切换与更新和 Hyperliquid 官方一致", async ({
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

  const oneHour = loadLatestRecordedCandle("1h");
  const expectedOneHour = buildExpectedKlineSnapshot(oneHour);
  expect(await extractKlineSnapshot(page)).toEqual(expectedOneHour);
  expect(await extractKlineSnapshot(referencePage)).toEqual(expectedOneHour);

  await Promise.all([switchKlineInterval(page, "15m"), switchKlineInterval(referencePage, "15m")]);
  const fifteenMinutes = loadLatestRecordedCandle("15m");
  const expectedFifteenMinutes = buildExpectedKlineSnapshot(fifteenMinutes);
  await expect.poll(async () => extractKlineSnapshot(page)).toEqual(expectedFifteenMinutes);
  await expect
    .poll(async () => extractKlineSnapshot(referencePage))
    .toEqual(expectedFifteenMinutes);

  const staleOneHourFrame = toCandleFrame(buildStaleIntervalProbe(oneHour));
  siglaAdapter.hlMock.emitWs("candle", staleOneHourFrame);
  referenceAdapter.fixture.emitWs("candle", staleOneHourFrame);
  await Promise.all([
    page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    ),
    referencePage.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    ),
  ]);
  expect(await extractKlineSnapshot(page)).toEqual(expectedFifteenMinutes);
  expect(await extractKlineSnapshot(referencePage)).toEqual(expectedFifteenMinutes);

  const updated = buildUpdatedCandle(fifteenMinutes);
  const updateFrame = toCandleFrame(updated);
  siglaAdapter.hlMock.emitWs("candle", updateFrame);
  referenceAdapter.fixture.emitWs("candle", updateFrame);
  const expectedUpdated = buildExpectedKlineSnapshot(updated);
  await expect.poll(async () => extractKlineSnapshot(page)).toEqual(expectedUpdated);
  await expect.poll(async () => extractKlineSnapshot(referencePage)).toEqual(expectedUpdated);
});
