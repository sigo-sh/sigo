import type { Locator } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 场景：杠杆编辑按交易 compact 判据选择 sheet，且在下单 Drawer 中安全嵌套。
 * 前置：TradingReady、录制 ETH 持仓；pending 场景暂停杠杆更新 ack。
 * 动作：两个入口打开、取消、继续编辑外层；pending 中尝试 Escape、遮罩及拖拽。
 * 断言：740/1000 全宽贴底，1001/1920 居中；完整控件单实例、外层保活、pending 不关闭。
 * 安全/清理：HL 网络完全 mock；pending ack 在 finally 释放，不触及 testnet。
 */
const account = scenarios.accountWithPositions();
test.use({
  hlMock: {
    info: { clearinghouseState: account.info },
    ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
  },
});

async function expectCompleteEditor(dialog: Locator): Promise<void> {
  await expect(dialog.getByRole("textbox", { name: "Adjust Leverage" })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Decrease leverage" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Increase leverage" })).toBeVisible();
  await expect(dialog.getByRole("slider")).toBeVisible();
  await expect(dialog.getByTestId("leverage-marks").getByRole("button")).toHaveCount(5);
  await expect(dialog.getByTestId("leverage-risk-note")).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Confirm", exact: true })).toBeDisabled();
  await expect(dialog.locator("[data-slot$='description']")).toBeVisible();
}

for (const width of [740, 1000]) {
  test(`${width}px 下单与 Positions 入口共用贴底 sheet，取消后外层可操作`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/trade/ETH");
    await page.getByTestId("mobile-open-buy").click();
    const orderDrawer = page.getByRole("dialog", { name: "Place Order", exact: true });
    await orderDrawer.getByTestId("leverage-btn").click();
    const dialog = page.getByTestId("leverage-dialog");
    await expect(dialog).toHaveAttribute("data-slot", "drawer-content");
    await expectCompleteEditor(dialog);
    await expect.poll(async () => (await dialog.boundingBox())?.y).toBeLessThan(900);
    await expect
      .poll(async () => {
        const rect = await dialog.boundingBox();
        return rect && Math.abs(rect.y + rect.height - 900);
      })
      .toBeLessThan(1);
    expect((await dialog.boundingBox())?.x).toBe(0);
    expect((await dialog.boundingBox())?.width).toBe(width);
    expect(
      await dialog.getByRole("heading").evaluate((node) => getComputedStyle(node).textAlign),
    ).toBe("left");
    const text = await dialog.innerText();

    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(orderDrawer).toBeVisible();
    await orderDrawer.getByTestId("size-input").fill("0.001");
    await expect(orderDrawer.getByTestId("size-input")).toHaveValue("0.001");
    await orderDrawer.getByTestId("size-input").fill("");
    await page.keyboard.press("Escape");
    await expect(orderDrawer).toBeHidden();

    await page.getByTestId("tab-positions").click();
    await page.getByTestId("pos-leverage").first().click();
    await expect(dialog).toHaveAttribute("data-slot", "drawer-content");
    await expectCompleteEditor(dialog);
    await expect(dialog).toHaveText(text, { useInnerText: true });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  });
}

for (const width of [1001, 1920]) {
  test(`${width}px 保留居中 dialog 与完整控件`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/en-US/trade/ETH");
    await page.getByTestId("leverage-btn").click();
    const dialog = page.getByTestId("leverage-dialog");
    await expect(dialog).toHaveAttribute("data-slot", "dialog-content");
    await expectCompleteEditor(dialog);
    await expect
      .poll(async () => {
        const rect = await dialog.boundingBox();
        return rect && Math.abs(rect.x + rect.width / 2 - width / 2);
      })
      .toBeLessThan(1);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  });
}

test.describe("compact pending", () => {
  let releaseLeverageAck: (() => void) | undefined;
  test.use({
    hlMock: {
      exchange: async (action) => {
        if (action.type !== "updateLeverage") throw new Error(`Unexpected action: ${action.type}`);
        await new Promise<void>((resolve) => {
          releaseLeverageAck = resolve;
        });
        return { status: "err", response: "fixture rejection" };
      },
    },
  });

  test("pending sheet 拒绝 Escape、遮罩和拖拽，失败后可取消并继续外层", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 900 });
    await page.goto("/en-US/trade/ETH");
    await page.getByTestId("mobile-open-buy").click();
    const orderDrawer = page.getByRole("dialog", { name: "Place Order", exact: true });
    await orderDrawer.getByTestId("leverage-btn").click();
    const dialog = page.getByTestId("leverage-dialog");
    await dialog.getByRole("button", { name: "Decrease leverage" }).click();
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    try {
      await expect(dialog.getByRole("textbox")).toBeDisabled();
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
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
      releaseLeverageAck?.();
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toBeHidden();
      await orderDrawer.getByTestId("size-input").fill("0.001");
      await expect(orderDrawer.getByTestId("size-input")).toHaveValue("0.001");
    } finally {
      releaseLeverageAck?.();
    }
  });
});
