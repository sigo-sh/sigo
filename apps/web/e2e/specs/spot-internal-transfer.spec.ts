import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

/**
 * 场景：Spot 分离账户从 Spot 向 Perps 划转 USDC。
 * 前置：确定性身份已登录，账户模式固定为 default（分离账户），录制余额提供 Spot USDC。
 * 动作：从 Spot 账户栏打开内部划转，选择 Spot→Perps，输入 5 USDC 并提交。
 * 断言：/exchange action 精确为 usdClassTransfer(amount=5,toPerp=true)，出现成功反馈；
 *       导航到 Perps 后同一入口仍在（分离账户在 perps / spot 页同一判据，SIGLA-1256）。
 * 安全/清理：HL /exchange 完全由密闭网 mock，应答不产生真实资金变动，无需清理。
 */
test.use({ hlMock: { info: { userAbstraction: "default" } } });

test("Spot 分离账户完成 Spot→Perps 内部划转，Perps surface 同样暴露入口（SIGLA-1256）", async ({
  page,
}) => {
  await page.goto("/en-US/trade/PURR/USDC");

  const accountActions = page
    .getByTestId("trade-account-panel")
    .getByTestId("trade-account-actions");
  const actionButtons = accountActions.getByRole("button");
  await expect(actionButtons).toHaveText(["Deposit", "Perps ⇄ Spot", "Withdraw"]);
  await expect(actionButtons.nth(0)).toHaveAttribute("data-variant", "secondary");
  await expect(actionButtons.nth(1)).toHaveAttribute("data-variant", "secondary");
  await expect(actionButtons.nth(2)).toHaveAttribute("data-variant", "secondary");

  const openTransfer = page.getByTestId("trade-account-internal-transfer");
  await expect(openTransfer).toBeVisible();
  await openTransfer.click();

  await page.getByTestId("internal-transfer-route-flip").click();
  await page.getByTestId("internal-transfer-amount-input").fill("5");
  const submit = page.getByTestId("internal-transfer-submit");
  await expect(submit).toBeEnabled();

  const transferRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    try {
      return (
        (request.postDataJSON() as { action?: { type?: string } }).action?.type ===
        "usdClassTransfer"
      );
    } catch {
      return false;
    }
  });
  await submit.click();

  const body = (await transferRequest).postDataJSON() as {
    action: { amount: string; toPerp: boolean; type: string };
  };
  expect(body.action.type).toBe("usdClassTransfer");
  expect(body.action.amount).toBe("5");
  expect(body.action.toPerp).toBe(true);
  await expectSuccessToast(page);

  await page.goto("/en-US/trade/ETH");
  await expect(page.getByTestId("trade-account-panel")).toBeVisible();
  await expect(page.getByTestId("trade-account-internal-transfer")).toBeVisible();
});
