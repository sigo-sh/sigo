import type { Locator } from "@playwright/test";

import type { IOrderLineAdapter } from "@sigla/charting-library";
import { definePlaywrightEvidenceMetadata } from "@sigla/test-evidence/playwright";

import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

/**
 * 场景：spot 挂单线跨图表 iframe 撤单（SIGLA-1209）。
 * 前置：PURR/USDC 限价买单 5 @ 2.5，cancel ack 暂停在可控门上。
 * 动作：触发 vendor 的 ✕ 回调，pending 时再触发一次，释放 ack 并推送空挂单帧。
 * 断言：图上标签/数量/4 位价格轴；/exchange 携 spot asset + oid；pending 不重复写；WS 清线。
 * 安全/清理：全程密闭网 mock；真实鼠标命中另由 ego-browser testnet 取证。
 */
const OID = 42;
const USER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const ORDERS = [
  {
    coin: "PURR/USDC",
    oid: OID,
    side: "B",
    limitPx: "2.5",
    sz: "5",
    origSz: "5",
    timestamp: 1,
    orderType: "Limit",
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0",
    reduceOnly: false,
    isPositionTpsl: false,
    tif: "Gtc",
    children: [],
  },
];

/** vendor canvas 没有 DOM 按钮；只在测试中读取实测的 adapter，不改变产品状态。 */
interface OrderSource {
  name(): string;
  adapter(): IOrderLineAdapter & { callOnCancel(): void };
  formatter(): { format(price: number): string };
}
interface VendorWindow extends Window {
  chartWidget?: { model(): { dataSources(): OrderSource[] } };
}

async function readOrderLines(chart: Locator) {
  return chart.evaluate((el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
      VendorWindow | undefined;
    return frame?.chartWidget
      ?.model()
      .dataSources()
      .filter((source) => source.name() === "Order")
      .map((source) => ({
        label: source.adapter().getText(),
        qty: source.adapter().getQuantity(),
        axis: source.formatter().format(source.adapter().getPrice()),
        editable: source.adapter().getEditable(),
        cancellable: source.adapter().getCancellable(),
      }));
  });
}

async function cancelChartOrder(chart: Locator): Promise<void> {
  await chart.evaluate((el) => {
    const frame = el.querySelector<HTMLIFrameElement>("iframe")?.contentWindow as
      VendorWindow | undefined;
    frame?.chartWidget
      ?.model()
      .dataSources()
      .find((source) => source.name() === "Order")
      ?.adapter()
      .callOnCancel();
  });
}

let releaseCancelAck: (() => void) | undefined;
let cancelRequests = 0;
test.use({
  hlMock: {
    info: { frontendOpenOrders: ORDERS },
    ws: {
      openOrders: { channel: "openOrders", data: { user: USER, dex: "", orders: ORDERS } },
      activeAssetCtx: {
        channel: "activeSpotAssetCtx",
        data: {
          coin: "PURR/USDC",
          ctx: {
            coin: "PURR/USDC",
            prevDayPx: "4.6252",
            dayNtlVlm: "2104.2832",
            markPx: "4.5795",
            midPx: "4.60235",
            circulatingSupply: "198730257.8314400017",
          },
        },
      },
    },
    exchange: async (action) => {
      if (action.type !== "cancel") throw new Error(`Unexpected exchange action: ${action.type}`);
      cancelRequests += 1;
      await new Promise<void>((resolve) => {
        releaseCancelAck = resolve;
      });
      return { status: "ok", response: { type: "cancel", data: { statuses: ["success"] } } };
    },
  },
});

test(
  "spot 图上撤单：正确 payload、pending 防重复与权威清线",
  definePlaywrightEvidenceMetadata({
    capabilityId: "spot.order.cancel",
    evidenceKind: "webJourney",
    scenarioIds: ["cancel-spot-chart-order"],
    layer: "e2e",
    platform: "web",
  }),
  async ({ page, hlMockHandle }) => {
    await page.goto("/en-US/trade/PURR/USDC");
    const chart = page.getByTestId("trading-view-chart");
    await expect(chart).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() => readOrderLines(chart))
      .toEqual([
        { label: "Limit 2.5000 N/A", qty: "5", axis: "2.5000", editable: false, cancellable: true },
      ]);

    const request = page.waitForRequest(
      (req) => req.url().endsWith("/exchange") && req.postDataJSON()?.action?.type === "cancel",
    );
    await cancelChartOrder(chart);
    await expect(page.locator('[data-sonner-toast][data-type="loading"]')).toBeVisible();
    await expect
      .poll(() => readOrderLines(chart))
      .toEqual([
        {
          label: "Limit 2.5000 N/A",
          qty: "5",
          axis: "2.5000",
          editable: false,
          cancellable: false,
        },
      ]);
    await cancelChartOrder(chart);
    expect(cancelRequests).toBe(1);
    expect((await request).postDataJSON().action).toEqual({
      type: "cancel",
      cancels: [{ a: 10000, o: OID }],
    });

    releaseCancelAck?.();
    await expectSuccessToast(page);
    await expect(page.locator('[data-sonner-toast][data-type="success"]')).toBeVisible();
    await expect.poll(() => hlMockHandle.wsSubscriberCount("openOrders")).toBeGreaterThan(0);
    hlMockHandle.emitWs("openOrders", {
      channel: "openOrders",
      data: { user: USER, dex: "", orders: [] },
    });
    await expect.poll(() => readOrderLines(chart)).toEqual([]);
  },
);
