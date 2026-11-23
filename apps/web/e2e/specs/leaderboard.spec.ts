import { expect, test } from "../fixtures/test";

/**
 * 场景：直达 locale-aware Leaderboard，并从两套导航访问同一路由。
 * 前置：stats-data leaderboard 被最小 11 行确定性 fixture 接管。
 * 动作：直达页面，检查桌面入口；切窄屏后打开响应式导航。
 * 断言：页面不再 Not Found，六列、前 10 行、脚注、桌面/响应式入口均已装配。
 * 安全/清理：只读 fixture，无外部网络或写入。
 */
test("Leaderboard 基础页面与两套导航完成装配", async ({ page }) => {
  const performance = (pnl: string) => [
    ["day", { pnl, roi: "0.1", vlm: "10000000" }],
    ["week", { pnl, roi: "0.1", vlm: "10000000" }],
    ["month", { pnl, roi: "0.1", vlm: "10000000" }],
    ["allTime", { pnl, roi: "0.1", vlm: "10000000" }],
  ];
  const leaderboardRows = Array.from({ length: 11 }, (_, index) => ({
    ethAddress: `0x${String(index + 1).padStart(40, "0")}`,
    accountValue: "100000",
    windowPerformances: performance(String(index)),
    prize: 0,
    displayName: index === 10 ? "Lao Gan Ma" : null,
  }));

  await page.route(/stats-data\.hyperliquid\.xyz\/(Mainnet|Testnet)\/leaderboard/, (route) =>
    route.fulfill({ json: { leaderboardRows } }),
  );
  await page.goto("/en-US/leaderboard");

  await expect(page).toHaveURL(/\/en-US\/leaderboard/);
  await expect(page.getByTestId("leaderboard-page")).toBeVisible();
  await expect(page.getByTestId("leaderboard-table").getByRole("columnheader")).toHaveCount(6);
  await expect(page.getByTestId("leaderboard-table").getByRole("row")).toHaveCount(11);
  await expect(page.getByTestId("leaderboard-table").locator("tbody tr").nth(0)).toContainText(
    "Lao Gan Ma",
  );
  await expect(page.getByTestId("leaderboard-table").locator("tbody tr").nth(1)).toContainText(
    "0x0000...0010",
  );
  await expect(page.getByTestId("leaderboard-footnote")).toContainText("ROI = PNL / max(100");
  await expect(page.getByTestId("nav-leaderboard")).toHaveAttribute("href", "/en-US/leaderboard");
  await expect(page.getByText("Not Found", { exact: true })).toHaveCount(0);

  for (const width of [1200, 1001]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId("leaderboard-table")).toBeVisible();
    await expect(page.getByTestId("leaderboard-table").getByRole("columnheader")).toHaveCount(6);
    expect(
      await page
        .getByTestId("leaderboard-table")
        .getByRole("table")
        .evaluate((table) => {
          const container = table.parentElement;
          return container !== null && container.scrollWidth === container.clientWidth;
        }),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(page.getByTestId("leaderboard-table")).toHaveCount(0);
  await expect(
    page.getByTestId("leaderboard-cards").locator('[data-slot="data-table-cards"] > dl'),
  ).toHaveCount(10);
  await page.getByRole("combobox", { name: "Sort", exact: true }).click();
  await expect(page.getByRole("option")).toHaveCount(8);
  await page.getByRole("option", { name: "Account Value: Ascending", exact: true }).click();
  await page.setViewportSize({ width: 1001, height: 900 });
  await expect(page.getByRole("columnheader", { name: "Account Value" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("leaderboard-table")).toHaveCount(0);
  await expect(
    page.getByTestId("leaderboard-cards").locator('[data-slot="data-table-cards"] > dl'),
  ).toHaveCount(10);
  expect(
    await page
      .getByTestId("leaderboard-page")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page.getByTestId("sidebar-drawer-trigger").click();
  await expect(page.getByTestId("nav-leaderboard")).toHaveAttribute("href", "/en-US/leaderboard");
});
