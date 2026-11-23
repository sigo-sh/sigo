import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

/**
 * 场景：Manual（分离）账户从 Portfolio 顶栏 Perps · Spot 完成 Spot→Perps 内部划转。
 * 前置：确定性身份已登录，账户模式固定为 default（Manual），录制余额提供 Spot USDC。
 * 动作：读顶栏按钮排；点 Perps · Spot，选择 Spot→Perps，输入 5 USDC 并提交。
 * 断言：Perps · Spot 插在 Swap 与 EVM · Core 之间；打开的是共享内部划转弹窗；
 *       /exchange action 精确为 usdClassTransfer(amount=5,toPerp=true)，出现成功反馈。
 * 安全/清理：HL /exchange 完全由密闭网 mock，应答不产生真实资金变动，无需清理。
 */
test.use({ hlMock: { info: { userAbstraction: "default" } } });

test(
  "Manual 账户从 Portfolio 顶栏 Perps · Spot 完成内部划转",
  { tag: "@smoke" },
  async ({ page }) => {
    await page.goto("/en-US/portfolio");
    await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();

    await expect(page.getByTestId("portfolio-header-actions").getByRole("button")).toHaveText([
      "Stake",
      "Swap",
      "Perps · Spot",
      "EVM · Core",
      "Account type",
      "Withdraw",
      "Deposit",
    ]);

    await page.getByRole("button", { name: "Perps · Spot", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Transfer USDC" })).toBeVisible();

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
    expect(body.action).toMatchObject({ type: "usdClassTransfer", amount: "5", toPerp: true });
    await expectSuccessToast(page);
  },
);
