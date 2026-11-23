import type { IChartWidgetApi, IOrderLineAdapter } from "@sigla/charting-library";

import { expect, test } from "../fixtures/test";
import { load, scenarios } from "../mocks/recordings";
import { TRADE_SETTINGS_KEY } from "../quickOrderFloatingWindow";

/**
 * 场景：SIGLA-1204 修复后，真实 vendor 的持仓、限价、TP/SL 叠加线可见。
 * 前置：录制账户持仓 + 三条订单；ETH 行情来自录制 ETH ctx，关闭 Quick Order 浮窗。
 * 动作：查看实际 adapter 文本、数量和 axis formatter，触发 SL 的取消回调。
 * 断言：Limit 与价格轴精度一致、qty 按 szDecimals；TP/SL 条件原串保留，取消进入既有确认。
 * 安全/清理：密闭网 HL fixture、无真实金融写入；OHLC/盘口仍为基线借用 shape，不作自然行情证据。
 */
interface VendorWindow extends Window {
  tradingViewApi?: { activeChart(): IChartWidgetApi };
  chartWidget?: {
    model(): {
      dataSources(): Array<{
        name(): string;
        adapter(): IOrderLineAdapter & { callOnCancel(): void };
        formatter(): { format(price: number): string };
      }>;
    };
  };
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

test.describe("持仓、限价与 TP/SL 线", () => {
  // 基线 activeAssetCtx 会把 BTC 帧改 coin；这里复用 ETH 录制，避免串币 mark 影响显示精度。
  const ethContext = load<[unknown, Array<Record<string, unknown>>]>(
    "info-metaAndAssetCtxs.json",
  )?.[1][4];
  if (ethContext === undefined) throw new Error("图表叠加层 E2E 缺少 ETH 行情录制");
  const triggerOrders = [
    {
      ...limitOrder,
      oid: 43,
      side: "S",
      orderType: "Take Profit Market",
      triggerCondition: "Price above 4000",
      triggerPx: "4000",
      isTrigger: true,
      reduceOnly: true,
    },
    {
      ...limitOrder,
      oid: 44,
      side: "S",
      orderType: "Stop Market",
      triggerCondition: "Price below 1000",
      triggerPx: "1000",
      isTrigger: true,
      reduceOnly: true,
    },
  ];
  const allOrders = [...orders, ...triggerOrders];
  test.use({
    viewport: { width: 1920, height: 1170 },
    hlMock: {
      info: { clearinghouseState: account.info, frontendOpenOrders: allOrders },
      ws: {
        ...(account.ws ? { clearinghouseState: account.ws } : {}),
        activeAssetCtx: { channel: "activeAssetCtx", data: { coin: "ETH", ctx: ethContext } },
        openOrders: {
          channel: "openOrders",
          data: { user: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", dex: "", orders: allOrders },
        },
      },
    },
  });

  test("真实 vendor 渲染精度一致的订单线；trigger 撤单保持既有确认策略", async ({
    page,
  }, testInfo) => {
    // 仅本场景关闭浮窗，截图同时保留三条订单 pill。
    await page.addInitScript((key) => {
      localStorage.setItem(
        key,
        JSON.stringify({ state: { quickOrderFloatingEnabled: false }, version: 1 }),
      );
    }, TRADE_SETTINGS_KEY);
    await page.goto("/en-US/trade/ETH");
    const chart = page.getByTestId("trading-view-chart");
    await expect(chart).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() =>
        chart.evaluate((el) => {
          const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
            VendorWindow | undefined;
          const sources = frame?.chartWidget?.model().dataSources();
          return {
            hasPosition: sources?.some((source) => source.name() === "Position"),
            orders: sources
              ?.filter((source) => source.name() === "Order")
              .map((source) => ({
                label: source.adapter().getText(),
                qty: source.adapter().getQuantity(),
                axis: source.formatter().format(source.adapter().getPrice()),
              })),
          };
        }),
      )
      .toEqual({
        hasPosition: true,
        orders: [
          { label: "Limit 1,500.0 N/A", qty: "0.0100", axis: "1,500.0" },
          { label: "TP Price > 4000", qty: "0.0100", axis: "4,000.0" },
          { label: "SL Price < 1000", qty: "0.0100", axis: "1,000.0" },
        ],
      });
    await chart.evaluate((el) => {
      const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
      const scale = frame.tradingViewApi!.activeChart().getPanes()[0]!.getMainSourcePriceScale()!;
      scale.setAutoScale(false);
      scale.setVisiblePriceRange({ from: 800, to: 5000 });
    });
    await page.screenshot({ path: testInfo.outputPath("tpsl-lines.png"), animations: "disabled" });
    await chart.evaluate((el) => {
      const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as VendorWindow;
      frame.chartWidget
        ?.model()
        .dataSources()
        .find(
          (source) => source.name() === "Order" && source.adapter().getText() === "SL Price < 1000",
        )
        ?.adapter()
        .callOnCancel();
    });
    await expect(page.getByTestId("tpsl-order-line-cancel-dialog")).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("tpsl-cancel-confirmation.png"),
      animations: "disabled",
    });
  });
});
