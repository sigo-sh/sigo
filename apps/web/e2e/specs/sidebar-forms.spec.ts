import { expect, test } from "../fixtures/test";

/**
 * Sidebar 三形态与全局收起状态（SIGLA-1778，ADR-0214 §1 / ADR-0200）。
 *
 * 场景：同一导航在 <1024 抽屉、1024–1279 强制图标栏、≥1280 展开/图标栏三种形态间切换。
 * 前置：确定性 TradingReady 基线。
 * 动作：逐档设视口；≥1280 用顶部按钮与 ⌘\ 切收起并跨页面 / 刷新观察。
 * 断言：形态与宽度；页面 scrollWidth ≤ innerWidth；收起状态全局唯一且持久；Bot 导航项（nav-bot）在图标栏内可见。
 * 安全/清理：只读导航，无写操作。
 */

const ROUTES = [
  "/en-US/trade/ETH",
  "/en-US/portfolio",
  "/en-US/earn",
  "/en-US/vaults",
  "/en-US/staking",
] as const;

const width = (page: import("@playwright/test").Page) =>
  page.getByTestId("app-sidebar").evaluate((el) => el.getBoundingClientRect().width);

test("768–1023px 收成抽屉且页面无横向溢出", async ({ page }) => {
  for (const route of ROUTES) {
    await page.setViewportSize({ width: 1000, height: 1170 });
    await page.goto(route);
    await expect(page.getByTestId("sidebar-drawer-bar")).toBeVisible();

    for (const w of [768, 800, 900, 1000, 1023]) {
      await page.setViewportSize({ width: w, height: 1170 });
      await expect(page.getByTestId("sidebar-drawer-trigger")).toBeVisible();
      await expect(page.getByTestId("app-sidebar")).toHaveCount(0);
      const measured = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        measured.scrollWidth,
        `${route} @ ${w}px scrollWidth ${measured.scrollWidth} innerWidth ${measured.innerWidth}`,
      ).toBeLessThanOrEqual(measured.innerWidth);
    }
  }
});

test("抽屉点导航跳转并自动关闭", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/en-US/trade/ETH");
  await page.getByTestId("sidebar-drawer-trigger").click();
  await page.getByTestId("nav-portfolio").click();
  await expect(page).toHaveURL(/\/portfolio/);
  await expect(page.getByTestId("nav-portfolio")).toBeHidden();
});

test("1024–1279px 强制图标栏，无展开按钮；含 Bot 项", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "sigla-sidebar",
      JSON.stringify({ state: { collapsed: false }, version: 0 }),
    ),
  );
  for (const w of [1024, 1279]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto("/en-US/portfolio");
    await expect(page.getByTestId("app-sidebar")).toBeVisible();
    expect(await width(page)).toBe(64);
    await expect(page.getByTestId("sidebar-toggle")).toHaveCount(0);
  }
  // Bot 已在侧栏导航里（SIGLA-1853）：图标栏也要带
  await expect(page.getByTestId("nav-bot")).toBeVisible();
  await expect(page.getByTestId("app-header")).toHaveCount(0);
});

test("≥1280 收起状态全局唯一：按钮 / ⌘\\ 切换，跨页面与刷新保持", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en-US/trade/ETH");
  // 从未切过：≥1440 默认展开
  await expect.poll(() => width(page)).toBe(248);

  await page.keyboard.press("Control+Backslash");
  await expect.poll(() => width(page)).toBe(64);

  await page.getByTestId("nav-portfolio").click();
  await expect(page).toHaveURL(/\/portfolio/);
  expect(await width(page)).toBe(64);

  await page.reload();
  await expect.poll(() => width(page)).toBe(64);

  await page.getByTestId("sidebar-toggle").click();
  await expect.poll(() => width(page)).toBe(248);
});

test("1280px 从未切过时默认图标栏", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/en-US/trade/ETH");
  await expect.poll(() => width(page)).toBe(64);
});

test("图标栏悬停只出 tooltip，不展开整栏", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/en-US/portfolio");
  await page.getByTestId("nav-earn").hover();
  await expect(page.getByRole("tooltip")).toHaveText("Earn");
  expect(await width(page)).toBe(64);
});

test("账户菜单入口可达；Settings → General 主题切换生效并持久", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en-US/portfolio");
  await page.getByTestId("account-popover-trigger").click();
  await expect(page.getByTestId("account-menu-referrals")).toBeVisible();
  await expect(page.getByTestId("account-menu-devices")).toHaveCount(0);
  await page.getByTestId("account-popover-settings").click();
  await page.getByTestId("settings-nav-general").click();

  await page.getByTestId("theme-light").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const stored = await page.evaluate(() => localStorage.getItem("sigla-theme"));
  expect(JSON.parse(stored ?? "{}").state.preference).toBe("light");
});

test("图标栏头像点击弹账户菜单且不展开左栏", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/en-US/portfolio");
  await page.getByTestId("account-popover-trigger").click();
  await expect(page.getByTestId("account-menu-referrals")).toBeVisible();
  expect(await width(page)).toBe(64);
});
