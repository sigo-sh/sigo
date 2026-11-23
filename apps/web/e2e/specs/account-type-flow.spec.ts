/**
 * 场景：已连接 master wallet 的账户从 Unified 切换到 Manual。
 * 前置：确定性 fixture 以 unifiedAccount 返回当前账户类型。
 * 动作：打开第三个账户配置按钮，选择 Manual 并确认 master 签名。
 * 断言：写 action 为 userSetAbstraction(disabled) 且 user=master，随后按钮更新为 Manual；
 *       L1 拒单（有持仓等）时 toast 给本地化前置条件提示、不出现 HL 原文，弹窗与类型保持不变。
 * 安全/清理：HL 读写均由密闭网 mock 接管，不修改真实账户，无需清理。
 */
import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/test";

let accountMode = "unifiedAccount";
let rejectSwitch = false;
const HL_REJECT =
  "Cannot disable unified account with open positions, open orders, or active TWAP orders";
const masterAddress = privateKeyToAccount(E2E_DEV_PK).address;

test.use({
  hlMock: {
    info: {
      userAbstraction: () => accountMode,
    },
    exchange: (action) => {
      if (action.type === "userSetAbstraction" && rejectSwitch) {
        return { status: "err", response: HL_REJECT };
      }
      if (action.type === "userSetAbstraction" && action.abstraction === "disabled") {
        accountMode = "disabled";
      }
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test("Account Type：Unified 经 master 签名切换为 Manual", async ({ page }) => {
  accountMode = "unifiedAccount";
  rejectSwitch = false;
  await page.goto("/en-US/trade/BTC");

  const accountTypeButton = page.getByTestId("account-type-btn");
  await expect(accountTypeButton).toHaveText("Unified");
  await accountTypeButton.click();

  const dialog = page.getByTestId("account-type-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radio")).toHaveCount(3);
  await page.getByTestId("account-type-option-manual").click();

  const exchangeRequest = page.waitForRequest((request) => request.url().endsWith("/exchange"));
  await dialog.getByRole("button", { name: "Confirm" }).click();

  const exchangePayload = (await exchangeRequest).postDataJSON();
  expect(exchangePayload).toMatchObject({
    action: {
      type: "userSetAbstraction",
      abstraction: "disabled",
    },
  });
  expect(exchangePayload.action.user.toLowerCase()).toBe(masterAddress.toLowerCase());
  await expect(dialog).toBeHidden();
  await expect(accountTypeButton).toHaveText("Manual");
});

test("Account Type：L1 拒单时给本地化前置条件提示，不透出 HL 原文", async ({ page }) => {
  accountMode = "unifiedAccount";
  rejectSwitch = true;
  await page.goto("/en-US/trade/BTC");

  const accountTypeButton = page.getByTestId("account-type-btn");
  await accountTypeButton.click();
  const dialog = page.getByTestId("account-type-dialog");
  await page.getByTestId("account-type-option-manual").click();
  await dialog.getByRole("button", { name: "Confirm" }).click();

  await expect(
    page.getByText(
      "Close all positions, open orders and active TWAP orders before switching account type.",
    ),
  ).toBeVisible();
  await expect(page.getByText(HL_REJECT)).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(accountTypeButton).toHaveText("Unified");
});
