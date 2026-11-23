import type { ResolutionString } from "@sigla/charting-library";

import {
  anchor,
  candles,
  markerScene,
  raw,
  windowFills,
  type VendorWindow,
} from "../chartTradeMarkers";
import { expect, test } from "../fixtures/test";
import { TRADE_SETTINGS_KEY } from "../quickOrderFloatingWindow";

/**
 * 场景：SIGLA-1208，窗口成交marker稳定展示。
 * 前置：密闭SDK/WS输入、真实v27 vendor；15m/D candles与150ms异步成交查询。
 * 动作：初挂、reload、平移、缩放、15m↔D，最后接收当前coin新fill。
 * 断言：tooltip原串、实际mark/bar时间、新fill后重新请求服务端聚合态。
 * 安全/清理：无真实HL写入；fixtures teardown撤回所有mock与页面会话。
 */
test.use({
  timezoneId: "UTC",
  viewport: { width: 1920, height: 1170 },
  hlMock: {
    info: { userFillsByTime: windowFills, candleSnapshot: candles },
    ws: { userFills: { channel: "userFills", data: { fills: [], isSnapshot: true } } },
  },
});

test("窗口异步成交标记经 reload/平移/缩放/15m↔D 保持原值，新fill debounce后重拉聚合态", async ({
  page,
  hlMockHandle,
}, testInfo) => {
  markerScene.rows = [raw];
  markerScene.requests.length = 0;
  await page.addInitScript(
    (key) =>
      localStorage.setItem(
        key,
        JSON.stringify({ state: { quickOrderFloatingEnabled: false }, version: 1 }),
      ),
    TRADE_SETTINGS_KEY,
  );
  await page.goto("/en-US/trade/ETH");
  const chart = page.getByTestId("trading-view-chart");
  const marks = () =>
    chart.evaluate((el) => {
      const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
        VendorWindow | undefined;
      return Object.values(
        frame?.chartWidget
          ?.model()
          .dataSources()
          .find((source) => source.name() === "UserDefinedBarsMarks")?._marks ?? {},
      ).map(({ text, time, tickmark }) => ({ text, time, tickmark }));
    });
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(async () => (await marks()).map((mark) => mark.text))
    .toEqual(["Close Short: 0.2 at 2613.0772"]);
  expect(markerScene.requests[0]).toMatchObject({ aggregateByTime: true });
  await chart.evaluate(async (el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    const api = frame.tradingViewApi!.activeChart();
    await api.setResolution("15" as ResolutionString);
  });
  await expect
    .poll(marks)
    .toEqual([
      { text: "Close Short: 0.2 at 2613.0772", time: anchor / 1000, tickmark: anchor / 1000 },
    ]);
  await page.screenshot({ path: testInfo.outputPath("perp-15m.png") });
  await chart.evaluate(async (el, anchor) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    await frame
      .tradingViewApi!.activeChart()
      .setVisibleRange({ from: anchor / 1000 - 9000, to: anchor / 1000 + 3000 });
  }, anchor);
  await expect.poll(marks).toHaveLength(1);
  await chart.evaluate(async (el, anchor) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    await frame
      .tradingViewApi!.activeChart()
      .setVisibleRange({ from: anchor / 1000 - 3600, to: anchor / 1000 + 1800 });
    await frame.tradingViewApi!.activeChart().setResolution("1D" as ResolutionString);
  }, anchor);
  const day = Math.floor(anchor / 86_400_000) * 86_400;
  await expect
    .poll(marks)
    .toEqual([{ text: "Close Short: 0.2 at 2613.0772", time: day, tickmark: day }]);
  await page.screenshot({ path: testInfo.outputPath("perp-daily.png") });
  await page.reload();
  await expect
    .poll(marks)
    .toEqual([{ text: "Close Short: 0.2 at 2613.0772", time: day, tickmark: day }]);
  await chart.evaluate(async (el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    await frame.tradingViewApi!.activeChart().setResolution("15" as ResolutionString);
  });
  await expect.poll(() => hlMockHandle.wsSubscriberCount("userFills")).toBeGreaterThan(0);
  markerScene.rows = [
    ...markerScene.rows,
    {
      ...raw,
      oid: 62033932424,
      tid: 8,
      time: anchor + 120_000,
      px: "2602.553",
      sz: "0.1",
      dir: "Open Long",
    },
  ];
  const before = markerScene.requests.length;
  hlMockHandle.emitWs("userFills", {
    channel: "userFills",
    data: { fills: [markerScene.rows[1]], isSnapshot: false },
  });
  await expect.poll(marks).toHaveLength(2);
  expect(markerScene.requests.length).toBeGreaterThan(before);
  expect(await marks()).toEqual(
    expect.arrayContaining([
      { text: "Open Long: 0.1 at 2602.553", time: anchor / 1000, tickmark: anchor / 1000 },
    ]),
  );
  await page.screenshot({ path: testInfo.outputPath("new-fill-aggregated.png") });
});
