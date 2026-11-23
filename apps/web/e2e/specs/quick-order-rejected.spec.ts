/**
 * 场景：Quick Order 收到协议 rejected 后保留确认上下文供用户重试。
 * 前置：确定性 fixture 已进入 TradingReady，`/exchange` 返回协议 error。
 * 动作：输入 BTC 数量，发起 Market Buy 并确认。
 * 断言：确认层转为 rejected、Confirm 恢复可用、错误可见且原始数量保留。
 * 安全/清理：HL 读写均由密闭网 mock 接管，无真实订单，无需清理。
 */
import { type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { deriveDevAgentPrivateKey } from "../../src/platform/auth/dev/localWalletSource";
import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/test";

const AGENT_ADDRESS = privateKeyToAccount(deriveDevAgentPrivateKey(E2E_DEV_PK as Hex)).address;
const REJECT_REASON = `User or API Wallet ${AGENT_ADDRESS} does not exist.`;
let placementCount = 0;

test.use({
  hlMock: {
    exchange: (action) => {
      if (action.type !== "order") {
        return { status: "ok", response: { type: "default" } };
      }
      placementCount += 1;
      return {
        status: "ok",
        response: { type: "order", data: { statuses: [{ error: REJECT_REASON }] } },
      };
    },
  },
});

test("Quick Order rejected：保留输入与确认层，并恢复 Confirm", async ({ page }) => {
  placementCount = 0;
  await page.goto("/en-US/trade/BTC");

  const amount = page.getByRole("textbox", { name: "Quick Order amount" });
  await amount.fill("0.001");
  await page.getByRole("button", { name: /Market Buy/ }).click();

  const dialog = page.getByTestId("order-confirm-dialog");
  const confirm = page.getByTestId("confirm-submit");
  // 快捷下单没有票据：抬头 Tag 只到类型（市价无 TIF Tag，无杠杆×模式），无 Margin 行；Reduce Only 为否不印。
  await expect(page.getByTestId("order-confirm-tags")).toHaveText("LongMarket");
  await expect(dialog).not.toContainText("Post Only");
  await expect(dialog).not.toContainText("Reduce Only");
  await expect(page.getByTestId("order-confirm-margin")).toHaveCount(0);
  await expect(page.getByTestId("order-confirm-size")).toContainText("USDC");
  await expect(page.getByTestId("order-confirm-fee")).toContainText("Fees");
  await confirm.click();

  await expect(dialog).toHaveAttribute("data-submission-state", "rejected");
  await expect(confirm).toBeEnabled();
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toContainText(
    "Your trading agent is no longer valid. Re-authorize to continue.",
  );
  // 数量按 lot 位补零展示（BTC szDecimals=5）；断言的是「原始数量保留」而非串型。
  await expect(dialog).toContainText("0.00100 BTC");
  expect(placementCount).toBe(1);
});
