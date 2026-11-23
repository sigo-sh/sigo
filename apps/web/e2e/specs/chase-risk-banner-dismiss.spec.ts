import type { Page } from "@playwright/test";

import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";

test.use({
  hlMock: {
    info: {
      orderStatus: {
        status: "order",
        order: {
          order: { oid: 10_000, sz: "0.001" },
          status: "canceled",
          statusTimestamp: 1_787_000_000_000,
        },
      },
    },
  },
});

async function startChaseOrder(page: Page): Promise<void> {
  // Terminate 按钮住 Chase 面板，先切过去才有得断言。
  await page.getByTestId("tab-chase").click();

  await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro).click();
  const chaseOption = page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.chase);
  await expect(chaseOption).toBeVisible();
  await chaseOption.click();
  await expect(page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.pro)).toContainText("Chase");

  await page.getByTestId("size-input").fill("0.001");
  await page.getByTestId("submit-order").click();

  const confirmDialog = page.getByTestId("order-confirm-dialog");
  await expect(confirmDialog).toBeVisible();
  await page.getByTestId("confirm-submit").click();
  await expect(confirmDialog).toBeHidden();
  await expect(page.getByTestId("chase-terminate-btn")).toBeVisible();
}

function readHiddenWarnings(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state?.hiddenWarnings ??
        []) as string[],
  );
}

/**
 * SIGLA-404：可隐藏 warning 的首个纵向切片。
 * 前置：确定性 TradingReady + BTC 盘口基线。
 * 动作：起一单 Chase → 关掉常驻风险横幅 → 整页 reload → 再起一单 Chase → 设置面恢复全部。
 * 断言：隐藏键按 `<network>:chase.browserLifecycle@*` 落 `sigla-trade-settings` 并跨整页 reload
 *   存活（reload 后新会话仍不弹横幅）；恢复按钮的 enabled 态跟着集合走；恢复后横幅回来。
 * 安全/清理：确定性 /exchange mock；测试结束销毁浏览器 context，runner 随标签页停止。
 */
test("Chase 风险横幅可永久隐藏，reload 后仍不显示，设置面可一键恢复", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");

  // 集合为空时恢复按钮 disabled——enabled 态从集合派生，没有第二个 boolean 真相源。
  await page.getByTestId("trade-settings-trigger").click();
  await page.getByTestId("trade-settings-tab-feature").click();
  const restore = page.getByTestId("restore-hidden-warnings");
  await expect(restore).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(restore).toHaveCount(0);

  await startChaseOrder(page);
  const banner = page.getByTestId("chase-risk-banner");
  await expect(banner).toContainText("Chase is running in this tab. Keep it open.");
  await page.getByTestId("chase-risk-details").click();
  const details = page.getByRole("dialog", { name: "Chase", exact: true });
  await expect(details).toContainText("Terminate stops chasing and cancels the remaining order.");
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();

  await banner.getByRole("button", { name: "Hide this warning" }).click();
  await expect(banner).toHaveCount(0);
  // 仍有活跃 chase 单——横幅消失是因为被隐藏，不是因为会话结束。
  await expect(page.getByTestId("chase-terminate-btn")).toBeVisible();

  // 键必须带 network 段：裸全局键会让 testnet 隐藏掉的警告在 mainnet（真钱）也消失。
  // 运行网络由构建期 env 播种（`seedDefaultNetwork` 不写 localStorage），故断形状不断字面量。
  const hiddenKeys = await readHiddenWarnings(page);
  expect(hiddenKeys).toHaveLength(1);
  expect(hiddenKeys[0]).toMatch(/^(?:mainnet|testnet):chase\.browserLifecycle@\*$/);

  await page.reload();
  expect(await readHiddenWarnings(page)).toEqual(hiddenKeys);

  // reload 冲掉了浏览器内的 chase runner，起新的一单验证隐藏偏好确实跨 reload 生效。
  await startChaseOrder(page);
  await expect(page.getByTestId("chase-risk-banner")).toHaveCount(0);

  await page.getByTestId("trade-settings-trigger").click();
  await page.getByTestId("trade-settings-tab-feature").click();
  await expect(restore).toBeEnabled();

  await restore.click();
  await expect(restore).toBeDisabled();
  expect(await readHiddenWarnings(page)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(restore).toHaveCount(0);
  await expect(page.getByTestId("chase-risk-banner")).toContainText(
    "Chase is running in this tab. Keep it open.",
  );
});
