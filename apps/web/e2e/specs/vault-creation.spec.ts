import { expect, test } from "../fixtures/test";

/**
 * 场景：Vault 创建真实表单→SDK签名→网络ack→反馈/新详情路由（SIGLA-1339）。
 * 前置：确定性TradingReady；已知Manual账户余额覆盖initial deposit和10k fee。
 * 断言：文本允许超打且禁提交；trim文本/六位整数/共用nonce进入exchange；成功关闭跳新地址。
 * 拒绝场景：原始HL原因toast，表单/输入保留，不跳转。
 * 安全：沿既有密闭HL网络边界，不发真实创建请求，不花testnet/mainnet资金。
 */
const createdAddress = "0x2222222222222222222222222222222222222222";
const clearinghouseState = {
  marginSummary: { accountValue: "10150", totalMarginUsed: "0", totalNtlPos: "0" },
  crossMarginSummary: { accountValue: "10150", totalMarginUsed: "0", totalNtlPos: "0" },
  crossMaintenanceMarginUsed: "0",
  withdrawable: "10150",
  assetPositions: [],
};
const spotState = { balances: [{ coin: "USDC", token: 0, total: "200", hold: "0" }] };
const vaultDetails = {
  name: "Alpha",
  vaultAddress: createdAddress,
  leader: "0xa0e654565c2b72dd402370359aff35e193d9eef2",
  description: "Momentum strategy",
  portfolio: [],
  apr: 0,
  followerState: null,
  leaderFraction: 1,
  leaderCommission: 0.1,
  followers: [],
  maxDistributable: 0,
  maxWithdrawable: 0,
  isClosed: false,
  relationship: { type: "normal" },
  allowDeposits: true,
  alwaysCloseOnWithdraw: false,
};
const reads = {
  info: {
    userAbstraction: "disabled",
    clearinghouseState,
    spotClearinghouseState: spotState,
    vaultDetails,
  },
  ws: {
    clearinghouseState: {
      channel: "clearinghouseState",
      data: { user: "0x0000000000000000000000000000000000000000", clearinghouseState },
    },
    spotState: {
      channel: "spotState",
      data: { user: "0x0000000000000000000000000000000000000000", spotState },
    },
  },
};

test.describe("创建成功", () => {
  test.use({
    hlMock: {
      ...reads,
      exchange: (action) =>
        action.type === "createVault"
          ? { status: "ok", response: { type: "createVault", data: createdAddress } }
          : { status: "ok", response: { type: "default" } },
    },
  });

  test("创建payload与成功回写组成同一旅程", async ({ page }) => {
    await page.goto("/en-US/vaults");
    await page.getByTestId("vault-create-open").click();
    const submit = page.getByTestId("vault-create-submit");
    await expect(submit).toBeDisabled();
    await page.getByTestId("vault-create-name").fill("x".repeat(51));
    await page.getByTestId("vault-create-description").fill("  Momentum strategy  ");
    await page.getByTestId("vault-create-deposit").fill("100.12");
    await expect(page.getByTestId("vault-create-name")).toHaveValue("x".repeat(51));
    await expect(page.getByTestId("vault-create-name")).toHaveAttribute("aria-invalid", "true");
    await expect(submit).toBeDisabled();
    await page.getByTestId("vault-create-name").fill("  Alpha  ");
    await expect(submit).toBeEnabled();
    const request = page.waitForRequest(
      (candidate) =>
        /\/exchange$/.test(candidate.url()) &&
        candidate.postDataJSON().action?.type === "createVault",
    );
    await submit.click();
    const body = (await request).postDataJSON() as {
      action: {
        type: string;
        name: string;
        description: string;
        initialUsd: number;
        nonce: number;
      };
      nonce: number;
      expiresAfter: number;
    };
    expect(body.action).toMatchObject({
      type: "createVault",
      name: "Alpha",
      description: "Momentum strategy",
      initialUsd: 100_120_000,
    });
    expect(body.action.nonce).toBe(body.nonce);
    expect(body.expiresAfter).toBeGreaterThan(body.nonce);
    await expect(page.locator('[data-sonner-toast][data-type="success"]')).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(`/en-US/vaults/${createdAddress}`);
    await expect(page.getByTestId("vault-detail")).toBeVisible();
  });
});

test.describe("创建拒绝", () => {
  test.use({
    hlMock: {
      ...reads,
      exchange: (action) =>
        action.type === "createVault"
          ? { status: "err", response: "Insufficient balance to create vault" }
          : { status: "ok", response: { type: "default" } },
    },
  });

  test("实际HL拒绝原因出现，表单仍可重试且不跳转", async ({ page }) => {
    await page.goto("/en-US/vaults");
    await page.getByTestId("vault-create-open").click();
    await page.getByTestId("vault-create-name").fill("  Alpha  ");
    await page.getByTestId("vault-create-description").fill("  Momentum strategy  ");
    await page.getByTestId("vault-create-deposit").fill("100");
    await page.getByTestId("vault-create-submit").click();
    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toContainText(
      "Insufficient balance to create vault",
    );
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByTestId("vault-create-name")).toHaveValue("  Alpha  ");
    await expect(page.getByTestId("vault-create-description")).toHaveValue("  Momentum strategy  ");
    await expect(page.getByTestId("vault-create-deposit")).toHaveValue("100");
    await expect(page.getByTestId("vault-create-submit")).toBeEnabled();
    await expect(page).toHaveURL("/en-US/earn?tab=vaults");
  });
});
