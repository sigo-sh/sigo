import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 场景：Open Orders 的 Cancel All 确认闸（确定性层，SIGLA-188）。
 * 前置：注入挂单；`/exchange` cancel 直接 ack。
 * 动作：点 Cancel All → 关闭弹窗 → 再开 → 点 Confirm。
 * 断言：只开弹窗时零 cancel 请求；关闭后仍零请求；Confirm 后恰好提交一次。
 * 安全/清理：网络完全 mock，不触及 testnet。
 */
const ORDERS = scenarios.accountWithOrders() as Array<{ oid: number }>;
let cancelRequestCount = 0;

test.use({
  hlMock: {
    info: { frontendOpenOrders: ORDERS },
    ws: {
      openOrders: {
        channel: "openOrders",
        data: {
          user: privateKeyToAccount(E2E_DEV_PK).address.toLowerCase(),
          dex: "",
          orders: ORDERS,
        },
      },
    },
    exchange: (action) => {
      if (action.type !== "cancel") throw new Error(`Unexpected exchange action: ${action.type}`);
      cancelRequestCount += 1;
      return {
        status: "ok",
        response: { type: "cancel", data: { statuses: ["success"] } },
      };
    },
  },
});

test("Cancel All：点击只开确认弹窗不撤单，Confirm 后恰好提交一次", async ({ page }) => {
  cancelRequestCount = 0;
  await page.goto("/en-US/trade/BTC");

  await page.getByTestId("tab-orders").click();
  await expect(page.getByTestId("orders-table")).toBeVisible();

  const cancelAllBtn = page.getByTestId("orders-cancel-all");
  await expect(cancelAllBtn).toBeEnabled();

  // 点击只开闸，不提交
  await cancelAllBtn.click();
  await expect(page.getByTestId("cancel-all-dialog")).toBeVisible();
  await expect(page.getByText("This will cancel all your open orders.")).toBeVisible();
  expect(cancelRequestCount, "开弹窗阶段零 cancel 请求").toBe(0);

  // 关闭弹窗一单不撤
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cancel-all-dialog")).toBeHidden();
  expect(cancelRequestCount, "关弹窗后仍零 cancel 请求").toBe(0);

  // 确认后才走既有批量撤单路径
  await cancelAllBtn.click();
  const cancelReqP = page.waitForRequest((req) => {
    if (!/\/exchange$/.test(req.url())) return false;
    try {
      return (req.postDataJSON() as { action?: { type?: string } })?.action?.type === "cancel";
    } catch {
      return false;
    }
  });
  await page.getByTestId("cancel-all-confirm").click();

  const body = (await cancelReqP).postDataJSON() as {
    action: { type: string; cancels: Array<{ a: number; o: number }> };
  };
  expect(body.action.cancels.length, "至少撤一单").toBeGreaterThan(0);
  await expect(page.getByText("All orders canceled.", { exact: true })).toBeVisible();
  expect(cancelRequestCount, "恰好提交一次").toBe(1);
});
