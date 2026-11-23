/**
 * 场景：Quick Order transport failure 持续 unknown 时阻止重复提交并允许主动关闭。
 * 前置：确定性 fixture 已进入 TradingReady，`/exchange` 中断且 orderStatus 返回 unknownOid。
 * 动作：输入 BTC 数量，发起 Market Buy 并确认，随后按 Escape 主动关闭。
 * 断言：unknown 警告可见、Confirm 禁用、placement 仅一次且恢复查询使用原 cloid；关闭后原始数量保留。
 * 安全/清理：HL 读写均由密闭网 mock 接管，无真实订单，无需清理。
 */
import { expect, test } from "../fixtures/test";

let placementCount = 0;
let placementCloid: unknown;
const statusQueryCloids: unknown[] = [];

test.use({
  hlMock: {
    abortExchange: (action) => {
      if (action.type !== "order") return false;
      placementCount += 1;
      placementCloid = (action.orders?.[0] as { c?: unknown } | undefined)?.c;
      return true;
    },
    info: {
      orderStatus: (request: { oid?: unknown }) => {
        statusQueryCloids.push(request.oid);
        return { status: "unknownOid" };
      },
    },
  },
});

test("Quick Order 持续 unknown：按原 cloid 恢复且 placement 仅一次", async ({ page }) => {
  placementCount = 0;
  placementCloid = undefined;
  statusQueryCloids.length = 0;
  await page.goto("/en-US/trade/BTC");

  const amount = page.getByRole("textbox", { name: "Quick Order amount" });
  await amount.fill("0.001");
  await page.getByRole("button", { name: /Market Buy/ }).click();

  const dialog = page.getByTestId("order-confirm-dialog");
  const confirm = page.getByTestId("confirm-submit");
  await confirm.click();

  await expect(dialog).toHaveAttribute("data-submission-state", "unknown");
  await expect(page.getByTestId("order-result-unknown")).toBeVisible();
  await expect(confirm).toBeDisabled();
  expect(placementCount).toBe(1);
  expect(placementCloid).toMatch(/^0x[0-9a-f]{32}$/i);
  expect(statusQueryCloids.length).toBeGreaterThan(0);
  expect(statusQueryCloids.every((cloid) => cloid === placementCloid)).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(amount).toHaveValue("0.001");
});
