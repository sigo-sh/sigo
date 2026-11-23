import { expect, test } from "../fixtures/test";

/**
 * 场景：Earn 页面通过 localized deep link、裸 deep link、桌面导航与移动菜单可达。
 * 前置：确定性 TradingReady 基线；Borrow/Lend 用户态与 reserve 由网络边界 mock。
 * 动作：直接访问两类 deep link，并分别从桌面 Portfolio 与移动 Portfolio 导航进入 Earn。
 * 断言：canonical locale URL、账户汇总宽度格式、导航顺序、唯一 active state 与移动菜单关闭。
 * 安全/清理：全动态网络 mock；没有任何写操作。
 */
test.use({
  hlMock: {
    info: {
      borrowLendUserState: {
        tokenToState: [
          [
            0,
            {
              borrow: { basis: "0", value: "0" },
              supply: { basis: "10", value: "10.00570775" },
            },
          ],
        ],
        health: "healthy",
        healthFactor: null,
      },
      allBorrowLendReserveStates: [
        [
          0,
          {
            supplyYearlyRate: "0.001",
            borrowYearlyRate: "0.05",
            oraclePx: "1",
            ltv: "0",
            totalSupplied: "1000",
            totalBorrowed: "100",
          },
        ],
      ],
    },
  },
});

test("Earn 页面与桌面、移动导航保持 locale-aware 可达", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });

  await page.goto("/zh-CN/earn?tab=lend");
  await expect(page).toHaveURL("/zh-CN/earn?tab=lend");
  await expect(page.getByTestId("earn-lend-tab")).toBeVisible();
  await expect(page.getByTestId("earn-page-title")).toHaveText("赚取收益");
  await expect(page.getByTestId("earn-summary-health-factor")).toHaveText("--");
  await expect(page.getByTestId("earn-summary-total-supplied-desktop")).toHaveText("$10.01");
  await expect(page.getByTestId("earn-summary-total-borrowed-desktop")).toHaveText("$0.00");
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);

  await page.goto("/earn");
  await expect(page).toHaveURL("/en-US/earn");
  await expect(page.getByTestId("earn-page-title")).toBeVisible();

  await page.goto("/en-US/portfolio");
  await expect(page.getByTestId("nav-portfolio")).toBeVisible();
  const desktopNavOrder = await page
    .locator('[data-testid="nav-portfolio"], [data-testid="nav-earn"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("data-testid")));
  expect(desktopNavOrder).toEqual(["nav-portfolio", "nav-earn"]);

  await page.getByTestId("nav-earn").click();
  await expect(page).toHaveURL("/en-US/earn");
  await expect(page.getByTestId("nav-earn")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("nav-portfolio")).not.toHaveAttribute("aria-current", "page");

  await page.setViewportSize({ width: 1000, height: 1170 });
  await page.getByTestId("earn-tab-lend").click();
  await expect(page.getByTestId("earn-summary-total-supplied-compact")).toHaveText("$10");
  await expect(page.getByTestId("earn-summary-total-borrowed-compact")).toHaveText("$0");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/zh-CN/portfolio");
  await page.getByTestId("sidebar-drawer-trigger").click();
  await expect(page.getByTestId("nav-earn")).toBeVisible();
  await expect(page.getByTestId("nav-earn")).toHaveAttribute("href", "/zh-CN/earn");

  await page.getByTestId("nav-earn").click();
  await expect(page).toHaveURL("/zh-CN/earn");
  await expect(page.getByTestId("earn-page-title")).toBeVisible();
  await expect(page.getByTestId("nav-earn")).toBeHidden();

  await page.getByTestId("sidebar-drawer-trigger").click();
  await expect(page.getByTestId("nav-earn")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("nav-portfolio")).not.toHaveAttribute("aria-current", "page");
});

test("Earn Borrow/Lend 请求失败时三项保持非金融占位", async ({ page }) => {
  await page.route(/hyperliquid(-testnet)?\.xyz\/info$/, async (route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === "borrowLendUserState" || body?.type === "allBorrowLendReserveStates") {
      await route.fulfill({ status: 500, json: { error: "borrow/lend unavailable" } });
      return;
    }
    await route.fallback();
  });

  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/earn?tab=lend");

  await expect(page.getByTestId("earn-summary-health-factor")).toHaveText("--");
  await expect(page.getByTestId("earn-summary-total-supplied-desktop")).toHaveText("--");
  await expect(page.getByTestId("earn-summary-total-borrowed-desktop")).toHaveText("--");
});
