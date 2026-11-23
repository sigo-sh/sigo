import type { Locator } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：SIGLA-1374 —— Staking 页 Transfer / Stake 弹窗与 Portfolio 页 Link Staking 弹窗，
 * ≤1000px 按官方口径改贴底全宽 sheet（复用 SIGLA-1155 的 compact 切换机制）。
 * 前置：确定性 TradingReady 基线；validator/委托/spot 余额与 stakingLink 状态全由网络边界 mock。
 * 动作：两条 compact 分带（740/1000 vs 1001/1920）各开一次弹窗；Stake 弹窗额外验 pending 态拒绝关闭。
 * 断言：compact 态贴底 + 全宽（data-slot=drawer-content）；desktop 态居中（data-slot=dialog-content）；
 *       pending 中 Escape / 遮罩点击 / 下拉手势均不关闭。
 * 安全/清理：/exchange 全由密闭网 mock 接管，不产生真实质押/链接变化。
 */
const VALIDATOR_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

// 具名常量：内层 describe 的 `test.use({ hlMock })` 会整体覆盖顶层（option 不深合并），须显式带上 info。
const SHARED_INFO = {
  validatorSummaries: () => [
    {
      validator: VALIDATOR_A,
      signer: VALIDATOR_A,
      name: "Alpha",
      description: "Alpha validator",
      nRecentBlocks: 10,
      stake: 123_490_000_000,
      isJailed: false,
      unjailableAfter: 0,
      isActive: true,
      commission: "0.01",
      stats: [["day", { uptimeFraction: "1.0", predictedApr: "0.05", nSamples: 1000 }]],
    },
  ],
  delegatorSummary: () => ({
    delegated: "12.9",
    undelegated: "3.5",
    totalPendingWithdrawal: "0.0",
    nPendingWithdrawals: 0,
  }),
  delegations: () => [{ validator: VALIDATOR_A, amount: "12.9", lockedUntilTimestamp: 1 }],
  delegatorRewards: () => [],
  delegatorHistory: () => [],
  spotClearinghouseState: () => ({
    balances: [{ coin: "HYPE", token: 1105, total: "2.667396", hold: "0", entryNtl: "0" }],
  }),
  userAbstraction: "unifiedAccount",
  userFees: () => ({ stakingLink: null }),
};

test.use({ hlMock: { info: SHARED_INFO } });

async function expectCompactSheet(dialog: Locator, width: number): Promise<void> {
  await expect(dialog).toHaveAttribute("data-slot", "drawer-content");
  await expect.poll(async () => (await dialog.boundingBox())?.y).toBeLessThan(900);
  await expect
    .poll(async () => {
      const rect = await dialog.boundingBox();
      return rect && Math.abs(rect.y + rect.height - 900);
    })
    .toBeLessThan(1);
  expect((await dialog.boundingBox())?.x).toBe(0);
  expect((await dialog.boundingBox())?.width).toBe(width);
}

async function expectCenteredDialog(dialog: Locator, width: number): Promise<void> {
  await expect(dialog).toHaveAttribute("data-slot", "dialog-content");
  await expect
    .poll(async () => {
      const rect = await dialog.boundingBox();
      return rect && Math.abs(rect.x + rect.width / 2 - width / 2);
    })
    .toBeLessThan(1);
}

for (const width of [740, 1000]) {
  test(`${width}px 下 Staking Transfer / Stake 弹窗贴底全宽`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/staking");

    await page.getByTestId("staking-open-transfer").click();
    const transferDialog = page.getByTestId("staking-transfer-dialog");
    await expectCompactSheet(transferDialog, width);
    await page.keyboard.press("Escape");
    await expect(transferDialog).toBeHidden();

    await page.getByTestId("staking-open-stake").click();
    const stakeDialog = page.getByTestId("staking-stake-dialog");
    await expectCompactSheet(stakeDialog, width);
    await page.keyboard.press("Escape");
    await expect(stakeDialog).toBeHidden();
  });
}

for (const width of [1001, 1920]) {
  test(`${width}px 下 Staking Transfer / Stake 弹窗保持居中`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/staking");

    await page.getByTestId("staking-open-transfer").click();
    const transferDialog = page.getByTestId("staking-transfer-dialog");
    await expectCenteredDialog(transferDialog, width);
    await page.keyboard.press("Escape");
    await expect(transferDialog).toBeHidden();

    await page.getByTestId("staking-open-stake").click();
    const stakeDialog = page.getByTestId("staking-stake-dialog");
    await expectCenteredDialog(stakeDialog, width);
    await page.keyboard.press("Escape");
    await expect(stakeDialog).toBeHidden();
  });
}

for (const width of [740, 1000]) {
  test(`${width}px 下 Portfolio Link Staking 弹窗贴底全宽`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/portfolio");
    await page.getByTestId("portfolio-link-staking").click();
    const dialog = page.getByTestId("link-staking-dialog");
    await expect(dialog).toBeVisible();
    await expectCompactSheet(dialog, width);
  });
}

for (const width of [1001, 1920]) {
  test(`${width}px 下 Portfolio Link Staking 弹窗保持居中`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/portfolio");
    await page.getByTestId("portfolio-link-staking").click();
    const dialog = page.getByTestId("link-staking-dialog");
    await expect(dialog).toBeVisible();
    await expectCenteredDialog(dialog, width);
  });
}

test.describe("compact pending", () => {
  let releaseDelegateAck: (() => void) | undefined;
  test.use({
    hlMock: {
      info: SHARED_INFO,
      exchange: async (action) => {
        if (action.type !== "tokenDelegate") throw new Error(`Unexpected action: ${action.type}`);
        await new Promise<void>((resolve) => {
          releaseDelegateAck = resolve;
        });
        return { status: "err", response: "fixture rejection" };
      },
    },
  });

  test("pending sheet 拒绝 Escape、遮罩和下拉手势", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 900 });
    await page.goto("/en-US/staking");
    await page.getByTestId("staking-open-stake").click();
    const dialog = page.getByTestId("staking-stake-dialog");
    await dialog.getByTestId("staking-validator-select").click();
    await page.getByRole("option", { name: /Alpha/ }).click();
    await page.getByPlaceholder("Amount").fill("1.5");
    await page.getByTestId("staking-delegate-submit").click();
    try {
      await expect(page.getByPlaceholder("Amount")).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveAttribute("data-state", "open");
      await page.mouse.click(8, 100);
      await expect(dialog).toHaveAttribute("data-state", "open");
      const rect = await dialog.boundingBox();
      expect(rect).not.toBeNull();
      await page.mouse.move(500, rect!.y + 20);
      await page.mouse.down();
      await page.mouse.move(500, 890, { steps: 10 });
      await page.mouse.up();
      await expect(dialog).toHaveAttribute("data-state", "open");
      expect((await dialog.boundingBox())?.y).toBe(rect!.y);
    } finally {
      releaseDelegateAck?.();
    }
  });
});
