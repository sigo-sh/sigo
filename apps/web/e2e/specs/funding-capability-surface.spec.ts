import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：充值 / 提现弹窗的 Asset 下拉是 `@sigla/funds` capability 的投影（SIGLA-294）。
 * 前置：确定性身份已登录；Unit 已授权但报价为空，USDT swap 未放量。
 * 动作：分别打开 Deposit 与 Withdraw 弹窗，展开 Asset 下拉读全部选项。
 * 断言：两个弹窗都只提供已发布的 USDC 能力，Unit 仅请求报价，不生成充值地址。
 * 安全/清理：纯只读展示，不触发 /exchange，无需清理。
 * 注：CCTP 报价（Circle iris-api + CoreDepositWallet eth_call）在本 spec 内自带 mock——
 *     确定性层禁出网，而两个弹窗的默认 route 就是 CCTP。
 */
async function openFundingSurface(page: Page): Promise<string[]> {
  const vendorRequests: string[] = [];
  page.on("request", (request) => {
    // 只认 vendor 主机名——dev server 会以 /@fs/ 形式请求同名源文件，按 URL 子串判会误报。
    if (/hyperunit/i.test(new URL(request.url()).hostname)) vendorRequests.push(request.url());
  });
  await page.route(/iris-api(-sandbox)?\.circle\.com/, (route) =>
    route.fulfill({
      json: [{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { high: 200000 } }],
    }),
  );
  // CoreDepositWallet 的提现转发费（HyperEVM eth_call）：确定性层禁出网，回一个 0 费用。
  await page.route(/rpc\.hyperliquid-testnet\.xyz\/evm/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: `0x${"0".repeat(64)}` }),
    }),
  );
  await page.goto("/en-US/trade/ETH");
  return vendorRequests;
}

test(
  "Deposit 弹窗只发布有报价的 USDC 能力，Unit 缺报价时不可用",
  { tag: "@smoke" },
  async ({ page }) => {
    const vendorRequests = await openFundingSurface(page);

    await page.getByTestId("trade-account-deposit").click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("deposit-unavailable")).toHaveCount(0);

    await dialog.getByRole("combobox", { name: "Asset" }).click();
    await expect(page.getByRole("option")).toHaveText([/USDC$/]);

    expect(vendorRequests).toEqual(["https://api.hyperunit-testnet.xyz/v2/estimate-fees"]);
  },
);

test(
  "Withdraw 弹窗只发布有报价的 USDC 能力，Unit 缺报价时不可用",
  { tag: "@smoke" },
  async ({ page }) => {
    const vendorRequests = await openFundingSurface(page);

    await page.getByTestId("trade-account-withdraw").click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("withdraw-unavailable")).toHaveCount(0);

    await dialog.getByRole("combobox", { name: "Asset" }).click();
    await expect(page.getByRole("option")).toHaveText([/USDC$/]);

    expect(vendorRequests).toEqual(["https://api.hyperunit-testnet.xyz/v2/estimate-fees"]);
  },
);
