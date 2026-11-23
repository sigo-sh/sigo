import { expect, test } from "../fixtures/test";

/**
 * 场景：Earn 页 Vaults / Staking / Lend 分组 tab 与旧 URL 重定向。
 * 前置：确定性网络 mock，无登录（汇总条登录后才渲染）。
 * 动作：打开 Earn，切 tab；访问旧 /vaults、/staking。
 * 断言：默认 Vaults；tab 走 URL search；旧 URL 落到对应 tab；Lend tab 保留四个写入口。
 * 安全/清理：只读场景，无真实写入，无需清理。
 */
test("Earn 默认 Vaults tab，切到 Staking / Lend 走 URL search", async ({ page }) => {
  await page.goto("/en-US/earn");
  await expect(page.getByTestId("earn-page-title")).toBeVisible();
  await expect(page.getByTestId("earn-tab-vaults")).toHaveAttribute("data-state", "active");
  await expect(page.getByTestId("vaults-tab")).toBeVisible();

  await page.getByTestId("earn-tab-staking").click();
  await expect(page).toHaveURL(/\/en-US\/earn\?tab=staking/);
  await expect(page.getByTestId("staking-tab")).toBeVisible();
  await expect(page.getByTestId("staking-open-stake")).toBeVisible();

  await page.getByTestId("earn-tab-lend").click();
  await expect(page).toHaveURL(/\/en-US\/earn\?tab=lend/);
  await expect(page.getByTestId("earn-lend-tab")).toBeVisible();
  for (const id of ["supply", "withdraw", "borrow", "repay"]) {
    await expect(page.getByTestId(`earn-global-${id}`)).toBeVisible();
  }
});

test("旧 /vaults 重定向到 Earn · Vaults", async ({ page }) => {
  await page.goto("/en-US/vaults");
  await expect(page).toHaveURL(/\/en-US\/earn\?tab=vaults/);
  await expect(page.getByTestId("earn-tab-vaults")).toHaveAttribute("data-state", "active");
});

test("旧 /staking 重定向到 Earn · Staking", async ({ page }) => {
  await page.goto("/en-US/staking");
  await expect(page).toHaveURL(/\/en-US\/earn\?tab=staking/);
  await expect(page.getByTestId("earn-tab-staking")).toHaveAttribute("data-state", "active");
});
