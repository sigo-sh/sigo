import type { IChartWidgetApi } from "@sigla/charting-library";
import type { CandleLibrarySymbolInfo } from "@sigla/charting-library/datafeed";

import { expect, test } from "../fixtures/test";

/**
 * 场景：SIGLA-1212，三个 web binding 的展示元数据穿过真实 v27 到价格 formatter。
 * 前置：密闭 HL 录制，新浏览器无已保存图表布局；真实 TradingView vendor。
 * 动作：依次查看 perp、spot、outcome 图表，读取价格文字与 Volume 图例。
 * 断言：逐值位数与三种上限准确；新图 Volume 均线隐藏、图例单值，标题保留市场名。
 * 安全/清理：仅密闭 mock 读与页面导航，无真实交易写入；不修改用户保存布局。
 */
interface VendorWindow extends Window {
  tradingViewApi?: { activeChart(): IChartWidgetApi };
  chartWidget?: {
    model(): {
      mainSeries(): { symbolInfo(): CandleLibrarySymbolInfo };
      dataSources(): Array<{
        name(): string;
        properties(): { state(): { styles?: { smoothedMA: { display: number } } } };
      }>;
    };
  };
}

test("逐值价格展示与新图 Volume 默认穿过真实 vendor", async ({ page }, testInfo) => {
  const chart = page.getByTestId("trading-view-chart");
  const read = () =>
    chart.evaluate((el) => {
      const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
        VendorWindow | undefined;
      const formatter = frame?.tradingViewApi?.activeChart().priceFormatter();
      const series = frame?.chartWidget?.model().mainSeries();
      const volume = frame?.chartWidget
        ?.model()
        .dataSources()
        .find((s) => s.name() === "Volume");
      const volumeLegend = [
        ...(frame?.document.querySelectorAll<HTMLElement>('[class^="legend-"]') ?? []),
      ].find((legend) => legend.innerText.startsWith("Volume"))?.innerText;
      return {
        kind: series?.symbolInfo().marketKind,
        name: series?.symbolInfo().name,
        negative: formatter?.format(-25.5),
        small: formatter?.format(0.00000012),
        zero: formatter?.format(0),
        maDisplay: volume?.properties().state().styles?.smoothedMA.display,
        volumeLegend,
      };
    });

  await page.goto("/en-US/trade/ETH");
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect.poll(read, { timeout: 30_000 }).toEqual({
    kind: "perp",
    name: "ETH",
    negative: "-25.500",
    small: "0.000000",
    zero: "0.000000",
    maDisplay: 0,
    volumeLegend: expect.stringMatching(/^Volume\n[\d.,KM]+$/),
  });
  await page.screenshot({
    path: testInfo.outputPath("volume-default.png"),
    animations: "disabled",
  });

  await page.goto("/en-US/trade/PURR/USDC");
  await expect.poll(read, { timeout: 30_000 }).toEqual({
    kind: "spot",
    name: "PURR/USDC",
    negative: "-25.500",
    small: "0.00000012",
    zero: "0.00000000",
    maDisplay: 0,
    volumeLegend: expect.stringMatching(/^Volume\n[\d.,KM]+$/),
  });

  await page.goto("/en-US/trade/may-cpi-year-over-year-below-43-no");
  await expect.poll(read, { timeout: 30_000 }).toEqual({
    kind: "outcome",
    name: "Below 4.3% No",
    negative: "-25.50000",
    small: "0.00000",
    zero: "0.00000",
    maDisplay: 0,
    volumeLegend: expect.stringMatching(/^Volume\n[\d.,KM]+$/),
  });
});
