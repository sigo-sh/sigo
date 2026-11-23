/**
 * Settings 分组页（SIGLA-1919）：`/settings` 跳 account；section 深链直达并高亮；hash 定位条目；
 * 搜索跨组过滤；非法 section 不渲染设置页；旧 `/devices` 路由已删。
 */
import { expect, test } from "@playwright/test";

test("/settings 跳到 account，导航高亮当前组", async ({ page }) => {
  await page.goto("/en-US/settings");
  await expect(page).toHaveURL(/\/en-US\/settings\/account$/);
  await expect(page.getByTestId("settings-nav-account")).toHaveAttribute("aria-current", "page");
});

for (const section of ["account", "devices", "security", "general", "agent", "trading"]) {
  test(`/settings/${section} 直达`, async ({ page }) => {
    await page.goto(`/en-US/settings/${section}`);
    await expect(page.getByTestId(`settings-nav-${section}`)).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
}

test("hash 深链滚到条目", async ({ page }) => {
  await page.goto("/en-US/settings/agent#model-key");
  await expect(page.getByTestId("settings-model-key")).toBeVisible();
});

test("搜索跨组命中，清空恢复", async ({ page }) => {
  await page.goto("/en-US/settings/account");
  await page.getByTestId("settings-search").fill("hide balances");
  await expect(page.getByTestId("settings-hide-balances")).toBeVisible();
  await page.getByTestId("settings-search").fill("");
  await expect(page.getByTestId("settings-wallet")).toBeVisible();
});

test("非法 section 不进设置页", async ({ page }) => {
  await page.goto("/en-US/settings/nope");
  await expect(page.getByTestId("settings-nav-account")).toHaveCount(0);
});
