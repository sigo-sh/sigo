import type { IChartWidgetApi, ResolutionString } from "@sigla/charting-library";

import { expect, test } from "../fixtures/test";
import type { InfoRequest } from "../mocks/fixtureRegistry";

/**
 * 场景：SIGLA-1214，冷门市场首屏历史尾部在真实 v27 延伸到上一桶。
 * 前置：密闭 HL mock 仅返回冻结的旧成交；浏览器时钟固定，新图无保存布局。
 * 动作：打开交易图并切到 1h，读取 vendor 公开导出与可见图例。
 * 断言：末根时间是上一桶，OHLC 均等于上一收盘，图例涨跌为零，历史仍非空。
 * 清理：只读密闭夹具，不发真实交易、不修改用户布局；浏览器上下文随 fixture 释放。
 */
interface VendorWindow extends Window {
  tradingViewApi?: { activeChart(): IChartWidgetApi };
}

test.use({
  hlMock: {
    info: {
      candleSnapshot: ({ req }: InfoRequest) =>
        [
          {
            t: 1_791_036_000_000,
            T: 1_791_039_599_999,
            s: "ETH",
            i: req?.interval,
            o: "0.624",
            h: "0.624",
            l: "0.227",
            c: "0.227",
            v: "30",
            n: 6,
          },
        ].filter((bar) => bar.t >= (req?.startTime ?? 0) && bar.t < (req?.endTime ?? Infinity)),
    },
  },
});

test("冷门市场末端平线穿过真实 vendor 显示当前零涨跌", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-10T00:30:00Z"));
  await page.goto("/en-US/trade/ETH");
  const chart = page.getByTestId("trading-view-chart");
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(() =>
      chart.evaluate((el) => {
        const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
          VendorWindow | undefined;
        return Boolean(frame?.tradingViewApi?.activeChart());
      }),
    )
    .toBe(true);
  await chart.evaluate(async (el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    await frame.tradingViewApi?.activeChart().setResolution("60" as ResolutionString);
  });

  await expect
    .poll(() =>
      chart.evaluate((el) => {
        const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
        return frame.tradingViewApi?.activeChart().dataReady();
      }),
    )
    .toBe(true);

  const read = () =>
    chart.evaluate(async (el) => {
      const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
      const api = frame.tradingViewApi?.activeChart();
      const exported = await api?.exportData({ includedStudies: [] });
      return {
        count: exported?.data.length ?? 0,
        last: Array.from(exported?.data.at(-1) ?? []),
        legend: frame.document.body.innerText,
      };
    });
  await expect
    .poll(async () => (await read()).last, { timeout: 30_000 })
    .toEqual([1_791_586_800, 0.227, 0.227, 0.227, 0.227]);
  const rendered = await read();
  expect(rendered.count).toBeGreaterThan(1);
  expect(rendered.legend).toContain("(0.00%)");
});
