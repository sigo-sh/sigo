import type {
  IChartingLibraryWidget,
  IChartWidgetApi,
  ResolutionString,
} from "@sigla/charting-library";

import { expect, test } from "../fixtures/test";

/**
 * 场景：SIGLA-1205，保存布局的一位 Precision 不能覆盖当前 outcome 的参考价精度。
 * 前置：录制 outcome 目录，两侧 mid 先到；真实 vendor 保存含一位 minTick 的布局。
 * 动作：保存当前图表后冷重载同一 outcome URL。
 * 断言：首挂已是五位的当前符号恢复五位 formatter，周期与指标继续保留。
 * 安全清理：密闭网与合成 mid，无真实写入；只在测试浏览器保存图表显示偏好。
 */
interface VendorWindow extends Window {
  // v27 runtime 的 chart 端也提供 applyOverrides，但声明只列 widget 端；真实 vendor 红绿已校准。
  tradingViewApi?: {
    activeChart(): IChartWidgetApi & Pick<IChartingLibraryWidget, "applyOverrides">;
  };
}

test.use({
  hlMock: {
    info: { allMids: { "#102180": "0.05", "#102181": "0.5" } },
    ws: {
      allMids: { channel: "allMids", data: { mids: { "#102180": "0.05", "#102181": "0.5" } } },
    },
  },
});

test("恢复旧图表布局：当前市场精度胜过保存的 minTick", async ({ page }) => {
  await page.goto("/en-US/trade/may-cpi-year-over-year-below-43-no");
  const chart = page.getByTestId("trading-view-chart");
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(() =>
      chart.evaluate((el) => {
        const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
          VendorWindow | undefined;
        return frame?.tradingViewApi?.activeChart().priceFormatter().format(0.5);
      }),
    )
    .toBe("0.50000");

  const saved = await chart.evaluate(async (el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    const chartApi = frame.tradingViewApi!.activeChart();
    chartApi.applyOverrides({ "mainSeriesProperties.minTick": "10,1,false" });
    await chartApi.setResolution("15" as ResolutionString);
    return {
      interval: chartApi.resolution(),
      studies: chartApi.getAllStudies().map((s) => s.name),
    };
  });
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("sigla.chart.layout.v1")))
    .toContain('"minTick":"10,1,false"');
  await page.reload();
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(() =>
      chart.evaluate((el) => {
        const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
          VendorWindow | undefined;
        const api = frame?.tradingViewApi?.activeChart();
        return {
          format: api?.priceFormatter().format(0.5),
          interval: api?.resolution(),
          studies: api?.getAllStudies().map((s) => s.name),
        };
      }),
    )
    .toEqual({ format: "0.50000", ...saved });
});
