import { definePlaywrightEvidenceMetadata } from "@sigla/test-evidence/playwright";

import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 场景：Open Orders 挂单表撤单（确定性层）。
 * 前置：注入一笔 BTC 限价挂单，并把 cancel ack 暂停在可控门上。
 * 动作：点挂单行 Cancel，观察 loading 后释放 ack。
 * 断言：`/exchange` cancel 携正确 oid；toast 显示 Canceling → Canceled order。
 * 安全/清理：网络完全 mock，不触及 testnet；页面关闭时释放未完成请求。
 */
const ORDERS = scenarios.accountWithOrders() as Array<{ oid: number }>;
const OID = ORDERS[0]!.oid; // 录制的 BTC 限价买单 oid
let releaseCancelAck: (() => void) | undefined;

test.use({
  hlMock: {
    info: { frontendOpenOrders: ORDERS },
    exchange: async (action) => {
      if (action.type !== "cancel") throw new Error(`Unexpected exchange action: ${action.type}`);
      await new Promise<void>((resolve) => {
        releaseCancelAck = resolve;
      });
      return {
        status: "ok",
        response: { type: "cancel", data: { statuses: ["success"] } },
      };
    },
  },
});

test(
  "撤单：挂单表点 Cancel → /exchange cancel 携正确 oid + 成功反馈",
  {
    tag: "@smoke",
    ...definePlaywrightEvidenceMetadata({
      capabilityId: "perps.order.cancel",
      evidenceKind: "webJourney",
      scenarioIds: ["cancel-open-order"],
      layer: "e2e",
      platform: "web",
    }),
  },
  async ({ page }) => {
    await page.goto("/en-US/trade/BTC");

    // 切到 Open Orders tab（testid，不依赖 i18n 文案）
    await page.getByTestId("tab-orders").click();

    // 挂单表渲染出行（注入的账户有一笔挂单）
    await expect(page.getByTestId("orders-table")).toBeVisible();
    const cancelBtn = page.getByTestId("order-cancel-btn").first();
    await expect(cancelBtn).toBeEnabled();

    // 捕获真正的撤单 /exchange 请求（按 action.type 过滤）
    const cancelReqP = page.waitForRequest((req) => {
      if (!/\/exchange$/.test(req.url())) return false;
      try {
        return (req.postDataJSON() as { action?: { type?: string } })?.action?.type === "cancel";
      } catch {
        return false;
      }
    });

    await cancelBtn.click();
    await expect(page.getByText("Canceling", { exact: true })).toBeVisible();
    await expect.poll(() => releaseCancelAck !== undefined).toBe(true);
    releaseCancelAck?.();
    await expect(page.getByText("Canceled order", { exact: true })).toBeVisible();

    const body = (await cancelReqP).postDataJSON() as {
      action: { type: string; cancels: Array<{ a: number; o: number }> };
    };
    expect(body.action.type).toBe("cancel");
    expect(body.action.cancels.length, "至少撤一单").toBeGreaterThan(0);
    expect(body.action.cancels[0]!.o, "撤单 oid = 挂单表那一行的 oid").toBe(OID);
  },
);
