import { expect, test } from "../fixtures/test";

const VAULT = "0x0047bad0f63ab1ca9621b9c7db59e9b2a4fad96d";

const clearinghouseState = {
  marginSummary: { accountValue: "535.699", totalMarginUsed: "0", totalNtlPos: "0" },
  crossMarginSummary: { accountValue: "535.699", totalMarginUsed: "0", totalNtlPos: "0" },
  crossMaintenanceMarginUsed: "0",
  withdrawable: "0",
  assetPositions: [],
};

const spotState = {
  balances: [{ coin: "USDC", token: 0, total: "535.699", hold: "0" }],
};

const vaultDetails = {
  name: "E2E Vault",
  vaultAddress: VAULT,
  leader: "0xa0e654565c2b72dd402370359aff35e193d9eef2",
  description: "Deterministic vault transfer fixture",
  portfolio: [],
  apr: 0.42,
  followerState: null,
  leaderFraction: 0.1,
  leaderCommission: 0.1,
  followers: [],
  maxDistributable: 0,
  maxWithdrawable: 0,
  isClosed: false,
  relationship: { type: "normal" },
  allowDeposits: true,
  alwaysCloseOnWithdraw: false,
};

test.use({
  hlMock: {
    info: {
      userAbstraction: "unifiedAccount",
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
  },
});

/**
 * 唯一确认门：MAX 取 unified spot USDC total−hold，并把 6 位整数精确交给 vaultTransfer（SIGLA-1336）。
 * UI enable/输入填充与协议 payload 同属一条存款 journey，不拆成重复确认门。
 */
test(
  "Vault Deposit MAX：535.699 USDC 向下取整为 535.69 并提交精确协议单位",
  { tag: "@smoke" },
  async ({ page }) => {
    await page.goto(`/en-US/vaults/${VAULT}`);
    await page.getByTestId("vault-deposit-open").click();

    const amount = page.getByTestId("vault-transfer-amount");
    const submit = page.getByTestId("vault-transfer-submit");
    await expect(amount).toBeVisible();

    await page.getByTestId("vault-transfer-max").click();
    await expect(amount).toHaveValue("535.69");
    await expect(submit).toBeEnabled();

    const transferRequest = page.waitForRequest((request) => {
      if (!/\/exchange$/.test(request.url())) return false;
      try {
        return (
          (request.postDataJSON() as { action?: { type?: string } }).action?.type ===
          "vaultTransfer"
        );
      } catch {
        return false;
      }
    });

    await submit.click();

    const body = (await transferRequest).postDataJSON() as {
      action: { type: string; vaultAddress: string; isDeposit: boolean; usd: number };
    };
    expect(body.action).toMatchObject({
      type: "vaultTransfer",
      vaultAddress: VAULT,
      isDeposit: true,
      usd: 535_690_000,
    });
    await expect(page.locator('[data-sonner-toast][data-type="success"]')).toBeVisible();
  },
);

/**
 * 确认门：详情页头→Dialog金额→MAX / 超额校验→取消→重开空值，封闭fixture下不发transfer。
 * 沿上方同一mode-aware余额fixture验装配，真实testnet自然QA不执行提交按钮。
 */
test(
  "Vault Dialog：页头入口、金额校验、MAX和取消重开完整接线",
  { tag: "@smoke" },
  async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 900 });
    await page.goto(`/en-US/vaults/${VAULT}`);
    await expect(page.getByTestId("vault-transfer-amount")).toHaveCount(0);
    await expect(page.getByTestId("vault-detail").locator("aside")).toHaveCount(0);
    await expect(page.getByTestId("vault-withdraw-open")).toBeDisabled();
    await page.getByTestId("vault-deposit-open").click();
    const dialog = page.getByTestId("vault-transfer-dialog");
    const amount = dialog.getByTestId("vault-transfer-amount");
    const submit = dialog.getByTestId("vault-transfer-submit");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-slot="dialog-description"]')).toHaveText(
      "Deposit funds to E2E Vault. The deposit lock-up period is 1 day.",
    );
    await expect(dialog.locator('[data-slot="alert-description"]')).toHaveText(
      "The E2E Vault vault uses active trading strategies that carry risk. Returns are not guaranteed, and you may lose some or all of your deposit. There is no compensation in case of loss. By continuing, you confirm that you understand and accept these risks.",
    );
    await amount.fill("535.70");
    await expect(dialog.locator('[data-slot="field-error"]')).toHaveText(
      "Amount exceeds available balance.",
    );
    await expect(submit).toBeDisabled();
    await dialog.getByTestId("vault-transfer-max").click();
    await expect(amount).toHaveValue("535.69");
    await expect(submit).toBeEnabled();
    // 740走全宽贴底；768边界与宽屏回原语居中，切视窗不丢金额或关闭入口。
    for (const { width, dialogWidth, left, verticalFraction, verticalPosition } of [
      { width: 740, dialogWidth: 740, left: 0, verticalFraction: 1, verticalPosition: 900 },
      { width: 768, dialogWidth: 480, left: 144, verticalFraction: 0.5, verticalPosition: 450 },
      { width: 1280, dialogWidth: 480, left: 400, verticalFraction: 0.5, verticalPosition: 450 },
    ]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(dialog.locator('[data-slot="dialog-close"]')).toBeVisible();
      await expect(amount).toHaveValue("535.69");
      await expect.poll(async () => (await dialog.boundingBox())?.x).toBe(left);
      await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(dialogWidth);
      await expect
        .poll(async () => {
          const rect = await dialog.boundingBox();
          return rect && Math.abs(rect.y + rect.height * verticalFraction - verticalPosition);
        })
        .toBeLessThan(1);
    }
    await dialog.locator('[data-slot="dialog-close"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("vault-deposit-open")).toBeFocused();
    await page.getByTestId("vault-deposit-open").click();
    await expect(amount).toHaveValue("");
    await expect(submit).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  },
);
