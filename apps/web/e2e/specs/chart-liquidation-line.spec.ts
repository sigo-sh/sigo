/**
 * 场景：SIGLA-1211 强平价使用原生只读 pill 与红色价格轴标签。
 * 前置：密闭 HL 录制账户显式覆盖 ETH liquidationPx，真实 TradingView v27。
 * 动作：切周期、恢复用户 drawing、reload，再切 BTC / ETH。
 * 断言：强平 order adapter 有红边框、中性填充、空 qty / tooltip、禁编辑 / 取消；价格不丢失。
 * 安全/清理：只读密闭 fixture，不作自然账户证据、不产生真实金融写入。
 */
import type { Locator } from "@playwright/test";

import type { IChartWidgetApi, IOrderLineAdapter, ResolutionString } from "@sigla/charting-library";

import { expect, test } from "../fixtures/test";
import { load, scenarios } from "../mocks/recordings";
import { TRADE_SETTINGS_KEY } from "../quickOrderFloatingWindow";

interface VendorWindow extends Window {
  tradingViewApi?: { activeChart(): IChartWidgetApi };
  chartWidget?: {
    model(): {
      dataSources(): Array<{
        name(): string;
        adapter(): IOrderLineAdapter;
        formatter(): { format(price: number): string };
      }>;
    };
  };
}
interface AccountFixture {
  assetPositions: Array<{ position: { coin: string; liquidationPx: string | null } }>;
}
interface AccountWsFixture {
  channel: "clearinghouseState";
  data: { clearinghouseState: AccountFixture };
}
const account = scenarios.accountWithPositions();
const info = structuredClone(account.info) as AccountFixture;
const ws = structuredClone(account.ws) as AccountWsFixture;
const position = info.assetPositions.find(({ position }) => position.coin === "ETH")?.position;
const wsPosition = ws.data.clearinghouseState.assetPositions.find(
  ({ position }) => position.coin === "ETH",
)?.position;
const ethContext = load<[unknown, Array<Record<string, unknown>>]>(
  "info-metaAndAssetCtxs.json",
)?.[1][4];
if (!position || !wsPosition || !ethContext) throw new Error("强平线 E2E 缺少 ETH 账户 / 行情录制");
position.liquidationPx = "1868.8";
wsPosition.liquidationPx = "1868.8";

test.use({
  viewport: { width: 1920, height: 1170 },
  hlMock: {
    info: { clearinghouseState: info },
    ws: {
      clearinghouseState: ws,
      activeAssetCtx: { channel: "activeAssetCtx", data: { coin: "ETH", ctx: ethContext } },
    },
  },
});

async function readLiquidation(chart: Locator) {
  return chart.evaluate((el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
      VendorWindow | undefined;
    const sources =
      frame?.chartWidget
        ?.model()
        .dataSources()
        .filter((source) => source.name() === "Order") ?? [];
    return sources.map((source) => {
      const line = source.adapter();
      return {
        text: line.getText(),
        price: line.getPrice(),
        qty: line.getQuantity(),
        tooltip: line.getTooltip(),
        editable: line.getEditable(),
        cancellable: line.getCancellable(),
        color: line.getLineColor(),
        body: line.getBodyBackgroundColor(),
        border: line.getBodyBorderColor(),
        bodyText: line.getBodyTextColor(),
        axis: source.formatter().format(line.getPrice()),
      };
    });
  });
}

const expected = [
  {
    text: "Liq. Price",
    price: 1868.8,
    qty: "",
    tooltip: "",
    editable: false,
    cancellable: false,
    color: "#ee4f5b",
    body: "rgba(31,31,31,1)",
    border: "#ee4f5b",
    bodyText: "#ee4f5b",
    axis: "1,868.8",
  },
];

test("强平 pill 在周期与 drawing 恢复、刷新后仍只读且价位正确", async ({ page }, testInfo) => {
  await page.addInitScript((key) => {
    localStorage.setItem(
      key,
      JSON.stringify({ state: { quickOrderFloatingEnabled: false }, version: 1 }),
    );
  }, TRADE_SETTINGS_KEY);
  await page.goto("/en-US/trade/ETH");
  const chart = page.getByTestId("trading-view-chart");
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => readLiquidation(chart)).toEqual(expected);
  const drawingId = await chart.evaluate(async (el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
    const api = frame.tradingViewApi!.activeChart();
    await api.setResolution("60" as ResolutionString);
    const drawing = api.createShape(
      { time: Math.floor(Date.now() / 1000), price: 2000 },
      { shape: "horizontal_line" },
    );
    if (drawing === null) throw new Error("用户 drawing 未创建");
    const scale = api.getPanes()[0]!.getMainSourcePriceScale()!;
    scale.setAutoScale(false);
    scale.setVisiblePriceRange({ from: 1800, to: 2800 });
    return drawing;
  });
  await expect.poll(() => readLiquidation(chart)).toEqual(expected);
  await page.screenshot({
    path: testInfo.outputPath("liquidation-pill.png"),
    animations: "disabled",
  });
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("sigla.chart.layout.v1")))
    .not.toBeNull();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("sigla.chart.drawings.v1.perp%3AETH")))
    .toContain(drawingId);
  await page.reload();
  await expect.poll(() => readLiquidation(chart)).toEqual(expected);
  await expect
    .poll(() =>
      chart.evaluate((el) => {
        const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
          VendorWindow | undefined;
        return frame?.tradingViewApi
          ?.activeChart()
          .getAllShapes()
          .map(({ id }) => id);
      }),
    )
    .toContain(drawingId);
  await page.getByTestId("market-symbol-trigger").click();
  await page.getByTestId("symbol-selector-search").fill("BTC");
  await page.getByTestId("symbol-row-BTC").click();
  await expect(page.getByTestId("market-display-name")).toHaveText("BTC-USDC");
  await expect.poll(() => readLiquidation(chart)).toEqual([]);
  await page.getByTestId("market-symbol-trigger").click();
  await page.getByTestId("symbol-selector-search").fill("ETH");
  await page.getByTestId("symbol-row-ETH").click();
  await expect(page.getByTestId("market-display-name")).toHaveText("ETH-USDC");
  await expect.poll(() => readLiquidation(chart)).toEqual(expected);
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
});
