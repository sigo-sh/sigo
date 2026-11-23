import type { Locator, Page } from "@playwright/test";

import type { IChartWidgetApi, ResolutionString } from "@sigla/charting-library";

import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 场景：SIGLA-1204 vendor 叠加层构造失败后，图表状态仍可持久化和恢复。
 * 前置：持仓 / 挂单独立 fixture；真实 vendor 的 trading formatter 构造点注入一次抛错。
 * 动作：改周期、图表类型并添加指标，然后 reload。
 * 断言：interval5/style2/RSI 写入 sigla.chart.layout.v1，reload 后真实图表保持同状态。
 * 安全/清理：只替换本机 vendor 响应；HL 密闭网 fixture、无真实交易写入，不修改入库 vendor。
 */
interface VendorWindow extends Window {
  tradingViewApi?: { activeChart(): IChartWidgetApi };
}

const account = scenarios.accountWithPositions();
const limitOrder = {
  coin: "ETH",
  oid: 42,
  side: "B",
  limitPx: "1500",
  sz: "0.01",
  origSz: "0.01",
  timestamp: 1,
  orderType: "Limit",
  triggerCondition: "N/A",
  isTrigger: false,
  triggerPx: "0",
  reduceOnly: false,
  isPositionTpsl: false,
  tif: "Gtc",
  children: [],
};
const orders = [limitOrder];

async function readSavedChart(page: Page) {
  return page.evaluate(() => {
    const layout = JSON.parse(localStorage.getItem("sigla.chart.layout.v1") ?? "null");
    const sources = layout?.state?.charts?.[0]?.panes?.flatMap(
      (pane: { sources: Array<{ type: string; state: object }> }) => pane.sources,
    );
    const main = sources?.find((source: { type: string }) => source.type === "MainSeries");
    return { interval: main?.state.interval, style: main?.state.style };
  });
}

async function readLiveChart(chart: Locator) {
  return chart.evaluate((el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
      VendorWindow | undefined;
    const api = frame?.tradingViewApi?.activeChart();
    return {
      interval: api?.resolution(),
      style: api?.chartType(),
      studies: api?.getAllStudies().map((study) => study.name),
    };
  });
}

for (const overlay of ["Position", "Order"]) {
  test.describe(overlay, () => {
    test.use({
      hlMock: {
        info: {
          ...(overlay === "Position" ? { clearinghouseState: account.info } : {}),
          frontendOpenOrders: orders,
        },
        ws: {
          ...(overlay === "Position" && account.ws ? { clearinghouseState: account.ws } : {}),
          openOrders: {
            channel: "openOrders",
            data: { user: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", dex: "", orders },
          },
        },
      },
    });

    test(`${overlay} 创建失败后周期、类型、指标仍落盘并在 reload 恢复`, async ({ page }) => {
      const warnings: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "warning") warnings.push(message.text());
      });
      await page.route("**/chart_library/bundles/library.*.js", async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        const seam = "_createFormatter(e) {";
        expect(body.split(seam)).toHaveLength(2);
        await route.fulfill({
          response,
          body: body.replace(
            seam,
            `${seam}
          if (this.name() === "${overlay}" && !window.__sigla1204Failed) {
            window.__sigla1204Failed = true;
            throw new Error("SIGLA-1204 injected overlay formatter failure");
          }`,
          ),
        });
      });
      await page.goto("/en-US/trade/ETH");
      const chart = page.getByTestId("trading-view-chart");
      await expect(chart).toBeVisible({ timeout: 60_000 });
      await expect
        .poll(() =>
          warnings.filter((warning) => warning.includes("injected overlay formatter failure")),
        )
        .toHaveLength(1);
      await expect(page.getByTestId("create-order-panel")).toBeVisible();

      await chart.evaluate(async (el) => {
        const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
        const api = frame.tradingViewApi!.activeChart();
        await api.setResolution("5" as ResolutionString);
        api.setChartType(2);
        await api.createStudy("Relative Strength Index", false, false);
      });
      await expect
        .poll(() => readLiveChart(chart))
        .toEqual({
          interval: "5",
          style: 2,
          studies: ["Volume", "Relative Strength Index"],
        });
      await expect.poll(() => readSavedChart(page)).toEqual({ interval: "5", style: 2 });

      await page.reload();
      await expect(chart).toBeVisible({ timeout: 60_000 });
      await expect
        .poll(() => readLiveChart(chart))
        .toEqual({
          interval: "5",
          style: 2,
          studies: ["Volume", "Relative Strength Index"],
        });
    });
  });
}
