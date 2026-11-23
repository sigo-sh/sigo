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

/**
 * 场景：SIGLA-1208，旧15m窗口查询晚于切D返回。
 * 前置：真实v27 vendor、密闭mock与150ms窗口查询，初挂marker已出现。
 * 动作：公开chart API清标记并扩大视口，确认REST进入后立即切D。
 * 断言：当前D仍显示近期fill的原串，time/tickmark匹配实际D bar。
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

test("15m旧窗口在切D后迟到，当前周期仍查询近期成交", async ({ page }) => {
  markerScene.rows = [raw];
  markerScene.requests.length = 0;
  await page.goto("/en-US/trade/ETH");
  const chart = page.getByTestId("trading-view-chart");
  const marks = () =>
    chart.evaluate((el) => {
      const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
      return Object.values(
        frame?.chartWidget
          ?.model()
          .dataSources()
          .find((source) => source.name() === "UserDefinedBarsMarks")?._marks ?? {},
      ).map(({ text, time, tickmark }) => ({ text, time, tickmark }));
    });
  await expect.poll(marks).toHaveLength(1);
  await chart.evaluate(async (el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    await frame.tradingViewApi!.activeChart().setResolution("15" as ResolutionString);
  });
  await expect.poll(marks).toHaveLength(1);
  const count = markerScene.requests.length;
  await chart.evaluate(async (el, anchor) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    const api = frame.tradingViewApi!.activeChart();
    api.clearMarks();
    await api.setVisibleRange({ from: anchor / 1000 - 864000, to: anchor / 1000 + 1800 });
    api.refreshMarks();
  }, anchor);
  await expect.poll(() => markerScene.requests.length, { intervals: [10] }).toBeGreaterThan(count);
  await chart.evaluate(async (el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    await frame.tradingViewApi!.activeChart().setResolution("1D" as ResolutionString);
  });
  const day = Math.floor(anchor / 86_400_000) * 86_400;
  await expect
    .poll(marks)
    .toEqual([{ text: "Close Short: 0.2 at 2613.0772", time: day, tickmark: day }]);
});
