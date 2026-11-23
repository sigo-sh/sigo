import type { IChartWidgetApi } from "@sigla/charting-library";

import { expect, test } from "../fixtures/test";

/**
 * 场景：SIGLA-1205，outcome 图表从冷 mid 到首帧 / 跨量级更新，价格轴精度就地生效。
 * 前置：录制 May CPI outcome 目录，初始 allMids 为空，真实 TradingView vendor。
 * 动作：打开 No 侧，推送两侧不同量级的 mid，再把当前 No 侧降到 0.05。
 * 断言：网格 minTick 从 8 → 5 → 6 位（冷 mid 上限 = 8 − szDecimals 0，SIGLA-1386）只跟 URL 侧 coin；文字恒 5 位（SIGLA-1212），iframe 不变。
 * 安全清理：密闭网、合成 mid 边界输入，无真实写入；基线 OHLC 借 BTC shape，不作行情证据。
 */
interface VendorWindow extends Window {
  tradingViewApi?: { activeChart(): IChartWidgetApi };
  chartWidget?: {
    model(): {
      mainSeries(): {
        symbolInfo(): { pricescale: number };
        properties(): { state(): { minTick: string } };
      };
    };
  };
}

test.use({
  hlMock: { ws: { allMids: { channel: "allMids", data: { mids: {} } } } },
});

test("outcome 冷 mid 与跨量级首帧：当前侧精度在同一 widget 更新", async ({
  page,
  hlMockHandle,
}) => {
  await page.goto("/en-US/trade/may-cpi-year-over-year-below-43-no");
  const chart = page.getByTestId("trading-view-chart");
  await expect(chart).toBeVisible({ timeout: 60_000 });
  const precision = () =>
    chart.evaluate((el) => {
      const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
        VendorWindow | undefined;
      return {
        format: frame?.tradingViewApi?.activeChart().priceFormatter().format(0.5),
        minTick: frame?.chartWidget?.model().mainSeries().properties().state().minTick,
        pricescale: frame?.chartWidget?.model().mainSeries().symbolInfo().pricescale,
      };
    });
  await expect.poll(precision, { timeout: 30_000 }).toEqual({
    format: "0.50000",
    // vendor 首帧用 symbolInfo.pricescale；参考价变化后才施加 minTick override。
    minTick: "default",
    pricescale: 100000000,
  });
  await chart.locator("iframe").evaluate((el) => el.setAttribute("data-sigla-mark", "frame"));
  await expect.poll(() => hlMockHandle.wsSubscriberCount("allMids")).toBeGreaterThan(0);

  hlMockHandle.emitWs("allMids", {
    channel: "allMids",
    data: { mids: { "#102180": "0.05", "#102181": "0.5" } },
  });
  await expect.poll(precision).toEqual({
    format: "0.50000",
    minTick: "100000,1,false",
    pricescale: 100000000,
  });
  await expect(chart.locator("iframe")).toHaveAttribute("data-sigla-mark", "frame");

  hlMockHandle.emitWs("allMids", {
    channel: "allMids",
    data: { mids: { "#102180": "0.5", "#102181": "0.05" } },
  });
  await expect.poll(precision).toEqual({
    format: "0.50000",
    minTick: "1000000,1,false",
    pricescale: 100000000,
  });
  await expect(chart.locator("iframe")).toHaveAttribute("data-sigla-mark", "frame");
});
