import type { Locator } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：SIGLA-1379 —— Earn 页 Supply / Withdraw / Borrow / Repay 四个弹窗，
 * ≤1000px 按官方口径改贴底全宽 sheet（复用 SIGLA-1374/SIGLA-1155 的 compact 切换机制）。
 * 前置：manual account、testnet（Borrow 网络闸只在 testnet 开）；USDC supply=10/borrow=5、
 *       HYPE collateral=1 已知，使四个入口按钮均可点；TradingReady。
 * 动作：两条 compact 分带（740/1000 vs 1001/1920）各开一次四个弹窗；Supply 弹窗额外验 pending 态拒绝关闭。
 * 断言：compact 态贴底 + 全宽（data-slot=drawer-content）；desktop 态居中（data-slot=dialog-content）；
 *       pending 中 Escape / 遮罩点击 / 下拉手势均不关闭。
 * 安全/清理：/exchange 全由密闭网 mock 接管，不产生真实 Supply/Withdraw/Borrow/Repay 或资金变化。
 */
const USDC = 0;
const HYPE = 1105;

function createGate(): { readonly promise: Promise<void>; readonly release: () => void } {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

let supplyGate = createGate();

test.use({
  hlMock: {
    info: {
      userAbstraction: "disabled",
      spotClearinghouseState: () => ({
        balances: [{ coin: "USDC", token: USDC, total: "10", hold: "0", entryNtl: "0" }],
      }),
      borrowLendUserState: () => ({
        tokenToState: [
          [USDC, { borrow: { basis: "5", value: "5" }, supply: { basis: "10", value: "10" } }],
          [HYPE, { borrow: { basis: "0", value: "0" }, supply: { basis: "1", value: "1" } }],
        ],
        health: "healthy",
        healthFactor: "4.7404",
      }),
      allBorrowLendReserveStates: () => [
        [
          USDC,
          {
            supplyYearlyRate: "0.001",
            borrowYearlyRate: "0.05",
            oraclePx: "1",
            ltv: "0",
            totalSupplied: "1000",
            totalBorrowed: "100",
          },
        ],
        [
          HYPE,
          {
            supplyYearlyRate: "0",
            borrowYearlyRate: "0",
            oraclePx: "72.93",
            ltv: "0.65",
            totalSupplied: "10",
            totalBorrowed: "0",
          },
        ],
      ],
    },
    exchange: async (action) => {
      if (action.type === "borrowLend" && action.operation === "supply") {
        await supplyGate.promise;
      }
      return { status: "ok", response: { type: "default" } };
    },
  },
});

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
  test(`${width}px 下 Earn Supply/Withdraw/Borrow/Repay 弹窗贴底全宽`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("sigla.network", "testnet"));
    await page.goto("/en-US/earn?tab=lend");
    await expect(page.getByTestId("earn-lend-tab")).toBeVisible();

    await page.getByTestId("supply-action-0").click();
    const supplyDialog = page.getByTestId("supply-dialog");
    await expectCompactSheet(supplyDialog, width);
    await page.keyboard.press("Escape");
    await expect(supplyDialog).toBeHidden();

    await page.getByTestId("withdraw-action-0").click();
    const withdrawDialog = page.getByTestId("withdraw-dialog");
    await expectCompactSheet(withdrawDialog, width);
    await page.keyboard.press("Escape");
    await expect(withdrawDialog).toBeHidden();

    await page.getByTestId("borrow-action-0").click();
    const borrowDialog = page.getByTestId("borrow-dialog");
    await expectCompactSheet(borrowDialog, width);
    await page.keyboard.press("Escape");
    await expect(borrowDialog).toBeHidden();

    await page.getByTestId("repay-action-0").click();
    const repayDialog = page.getByTestId("repay-dialog");
    await expectCompactSheet(repayDialog, width);
    await page.keyboard.press("Escape");
    await expect(repayDialog).toBeHidden();
  });
}

for (const width of [1001, 1920]) {
  test(`${width}px 下 Earn Supply/Withdraw/Borrow/Repay 弹窗保持居中`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("sigla.network", "testnet"));
    await page.goto("/en-US/earn?tab=lend");
    await expect(page.getByTestId("earn-lend-tab")).toBeVisible();

    await page.getByTestId("supply-action-0").click();
    const supplyDialog = page.getByTestId("supply-dialog");
    await expectCenteredDialog(supplyDialog, width);
    await page.keyboard.press("Escape");
    await expect(supplyDialog).toBeHidden();

    await page.getByTestId("withdraw-action-0").click();
    const withdrawDialog = page.getByTestId("withdraw-dialog");
    await expectCenteredDialog(withdrawDialog, width);
    await page.keyboard.press("Escape");
    await expect(withdrawDialog).toBeHidden();

    await page.getByTestId("borrow-action-0").click();
    const borrowDialog = page.getByTestId("borrow-dialog");
    await expectCenteredDialog(borrowDialog, width);
    await page.keyboard.press("Escape");
    await expect(borrowDialog).toBeHidden();

    await page.getByTestId("repay-action-0").click();
    const repayDialog = page.getByTestId("repay-dialog");
    await expectCenteredDialog(repayDialog, width);
    await page.keyboard.press("Escape");
    await expect(repayDialog).toBeHidden();
  });
}

test.describe("compact pending", () => {
  test("pending sheet 拒绝 Escape、遮罩和下拉手势", async ({ page }) => {
    supplyGate = createGate();
    await page.setViewportSize({ width: 1000, height: 900 });
    await page.addInitScript(() => localStorage.setItem("sigla.network", "testnet"));
    await page.goto("/en-US/earn?tab=lend");
    await page.getByTestId("supply-action-0").click();
    const dialog = page.getByTestId("supply-dialog");
    await page.getByPlaceholder("Amount").fill("1");
    await page.getByTestId("supply-confirm").click();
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
      supplyGate.release();
    }
  });
});
