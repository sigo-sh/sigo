/**
 * 场景：Quick Order 延迟 accepted 时保持确认层忙态，完成后清理输入。
 * 前置：确定性 fixture 已进入 TradingReady，`/exchange` 延迟返回 resting ack。
 * 动作：输入 BTC 数量，发起 Market Buy 并确认。
 * 断言：等待期间禁用 Confirm、隐藏关闭入口且 Escape 无效；accepted 后关闭并清空输入。
 * 安全/清理：HL 读写均由密闭网 mock 接管，无真实订单，无需清理。
 */
import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

let placementCount = 0;

test.use({
  hlMock: {
    exchange: async (action) => {
      if (action.type !== "order") {
        return { status: "ok", response: { type: "default" } };
      }
      placementCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 800));
      return {
        status: "ok",
        response: { type: "order", data: { statuses: [{ resting: { oid: 20_001 } }] } },
      };
    },
  },
});

test("Quick Order 延迟 ack：确认层保持、锁住关闭与重复提交，accepted 后清理", async ({ page }) => {
  placementCount = 0;
  await page.goto("/en-US/trade/BTC");

  const amount = page.getByRole("textbox", { name: "Quick Order amount" });
  await amount.fill("0.001");
  await page.getByRole("button", { name: /Market Buy/ }).click();

  const dialog = page.getByTestId("order-confirm-dialog");
  const confirm = page.getByTestId("confirm-submit");
  await expect(dialog).toBeVisible();
  await confirm.click();

  await expect(dialog).toHaveAttribute("data-submission-state", "confirming");
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /close/i })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  await expectSuccessToast(page);
  await expect(dialog).toBeHidden();
  await expect(amount).toHaveValue("");
  expect(placementCount).toBe(1);
});
