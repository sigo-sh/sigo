import type { PortfolioHistoryRange } from "@sigla/portfolio";

import { expect, test } from "../fixtures/test";

const AUG_18_2026 = Date.UTC(2026, 7, 18, 6, 30);
const AUG_18_NOON_2026 = Date.UTC(2026, 7, 18, 12, 30);
const AUG_19_2026 = Date.UTC(2026, 7, 19, 6, 30);

function historyEntry(
  range: PortfolioHistoryRange,
  accountValue: string,
  pnl: string,
): readonly [
  PortfolioHistoryRange,
  {
    readonly accountValueHistory: ReadonlyArray<readonly [number, string]>;
    readonly pnlHistory: ReadonlyArray<readonly [number, string]>;
    readonly vlm: string;
  },
] {
  return [
    range,
    {
      accountValueHistory: [
        [AUG_18_2026, accountValue],
        [AUG_18_NOON_2026, accountValue],
        [AUG_19_2026, accountValue],
      ],
      pnlHistory: [
        [AUG_18_2026, pnl],
        [AUG_18_NOON_2026, pnl],
        [AUG_19_2026, pnl],
      ],
      vlm: "1000",
    },
  ];
}

test.use({
  hlMock: {
    info: {
      userAbstraction: "unifiedAccount",
      clearinghouseState: {
        marginSummary: {
          accountValue: "900",
          totalNtlPos: "0",
          totalRawUsd: "900",
          totalMarginUsed: "0",
        },
        crossMarginSummary: {
          accountValue: "900",
          totalNtlPos: "0",
          totalRawUsd: "900",
          totalMarginUsed: "0",
        },
        crossMaintenanceMarginUsed: "0",
        withdrawable: "900",
        assetPositions: [],
        time: AUG_19_2026,
      },
      spotClearinghouseState: {
        balances: [{ coin: "USDC", token: 0, total: "100", hold: "0", entryNtl: "0" }],
      },
      userVaultEquities: [
        {
          vaultAddress: "0x0047bad0f63ab1ca9621b9c7db59e9b2a4fad96d",
          equity: "7.25",
          lockedUntilTimestamp: 0,
        },
      ],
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
      borrowLendUserState: {
        tokenToState: [
          [
            0,
            {
              borrow: { basis: "0", value: "0" },
              supply: { basis: "10", value: "10" },
            },
          ],
        ],
        health: "healthy",
        healthFactor: null,
      },
      portfolio: [
        historyEntry("day", "1000", "-42.5"),
        historyEntry("week", "1100", "20"),
        historyEntry("month", "1234.56", "30"),
        historyEntry("allTime", "1500", "40"),
        historyEntry("perpDay", "600", "-15"),
        historyEntry("perpWeek", "650", "16"),
        historyEntry("perpMonth", "700", "17"),
        historyEntry("perpAllTime", "750", "18"),
      ],
      userFees: {
        dailyUserVlm: [{ date: "2026-08-17", exchange: "0", userAdd: "1000", userCross: "5000" }],
        userCrossRate: "0.00045",
        userAddRate: "0.00015",
        userSpotCrossRate: "0.0007",
        userSpotAddRate: "0.0004",
        activeReferralDiscount: "0.0",
        activeStakingDiscount: { bpsOfMaxSupply: "0.0", discount: "0.0" },
        // 与 testnet 实测同构（SIGLA-1158）：这里只取 2 档 vip + 1 档 mm，够断言「行数来自响应」。
        feeSchedule: {
          cross: "0.00045",
          add: "0.00015",
          spotCross: "0.0007",
          spotAdd: "0.0004",
          tiers: {
            vip: [
              {
                ntlCutoff: "5000000.0",
                cross: "0.0004",
                add: "0.00012",
                spotCross: "0.0006",
                spotAdd: "0.0003",
              },
              {
                ntlCutoff: "7000000000.0",
                cross: "0.00024",
                add: "0.0",
                spotCross: "0.00025",
                spotAdd: "0.0",
              },
            ],
            mm: [{ makerFractionCutoff: "0.005", add: "-0.00001" }],
          },
          referralDiscount: "0.04",
          stakingDiscountTiers: [{ bpsOfMaxSupply: "0.0", discount: "0.0" }],
        },
      },
    },
  },
});

/**
 * 场景：Unified 账户的 Portfolio 页渲染当前权益摘要。
 * 前置：Spot=$100、Perps accountValue=$900、Vault=$7.25、Earn=$10 的确定性夹具。
 * 动作：打开 Portfolio 页。
 * 断言：Trading 忽略 Perps accountValue；Total 仅累加 Trading + Vault + Earn（Vault 行按稿单列）；
 * Staking Account 行单列展示（Staking Balance + Total Staked，不进 Total；以 HYPE 计价，夹具无质押故为 0 HYPE）。
 * 安全/清理：全程密闭网 mock，无真实资金写入。
 */
test("Portfolio 页渲染 Unified 权益摘要与活动分区", async ({ page }) => {
  await page.goto("/en-US/portfolio");

  await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();
  await expect(page.getByTestId("portfolio-equity-total")).toContainText("$117.25");
  await expect(page.getByTestId("portfolio-equity-trading")).toContainText("$100.00");
  await expect(page.getByTestId("portfolio-equity-vault")).toContainText("$7.25");
  await expect(page.getByTestId("portfolio-equity-earn")).toContainText("$10.00");
  await expect(page.getByTestId("portfolio-equity-staking")).toContainText("0 HYPE");
  await expect(page.locator('[data-testid^="portfolio-equity-"]')).toHaveCount(5);
  // 活动 tabs（balances/positions…）在场，证读投影装配出来
  await expect(page.getByRole("tab").first()).toBeVisible();
});

/**
 * 场景：Portfolio overview 消费 active master address 的 userFees。
 * 前置：userFees 返回 $6k completed-day volume 与两套费率。
 * 动作：观察默认 Perps，再切换到 Spot。
 * 断言：Volume 紧凑显示，费率标签和值均为 Taker / Maker 顺序。
 * 安全/清理：确定性只读 /info mock，无写操作。
 */
test("Portfolio 显示 14D Volume 并按 Taker / Maker 顺序切换 Perps 与 Spot 费率", async ({
  page,
}) => {
  await page.goto("/en-US/portfolio");

  await expect(page.getByTestId("portfolio-14d-volume")).toHaveText("$6K");
  await expect(page.getByTestId("portfolio-fees-card")).toContainText("Fees (Taker / Maker)");
  await expect(page.getByTestId("portfolio-fee-rates")).toHaveText("0.0450% / 0.0150%");

  await page.getByTestId("portfolio-fee-market").getByRole("button").click();
  await page.getByRole("menuitem").nth(1).click();
  await expect(page.getByTestId("portfolio-fee-rates")).toHaveText("0.0700% / 0.0400%");
});

/**
 * 场景：Fee Schedule 弹窗的档位表来自 userFees.feeSchedule，而不是壳内写死的档位。
 * 前置：userFees 带 2 档 vip（5M / 7B cutoff）+ 1 档 mm，14D 加权量 $6k。
 * 动作：点击 View fee schedule。
 * 断言：表有 Tier 0–2 三行；Tier 0 上沿 = 5M；当前档（Tier 0）高亮；返佣表 1 行。
 * 安全/清理：确定性只读 /info mock，无写操作。
 */
test("Portfolio Fee Schedule 弹窗的档位行与当前档来自 userFees", async ({ page }) => {
  await page.goto("/en-US/portfolio");

  await page.getByRole("button", { name: "View fee schedule" }).click();
  const dialog = page.getByRole("dialog", { name: "Fee Schedule" });
  const feeTable = dialog.getByRole("table").first();

  await expect(feeTable.getByRole("row")).toHaveCount(4); // 表头 + Tier 0..2
  await expect(feeTable.getByRole("row").nth(1)).toContainText("≤ $5,000,000");
  await expect(feeTable.getByRole("row").nth(3)).toContainText("> $7,000,000,000");
  // 当前档高亮：只有 Tier 0 行带加粗强调（dark 下 text-primary 与正文几乎同色，须靠字重区分）
  await expect(feeTable.getByRole("row").nth(1).locator("span.font-bold")).toHaveCount(6);
  await expect(feeTable.getByRole("row").nth(2).locator("span.font-bold")).toHaveCount(0);
  await expect(dialog.getByRole("table").nth(1).getByRole("row")).toHaveCount(2); // 表头 + 1 档
});

/**
 * 场景：图表 tooltip 的时间粒度随时间窗分档（SIGLA-1285）。
 * 前置：day/week/month/allTime 夹具的采样点落在 2026-08-18/19。
 * 动作：切到 7D hover，再切到 30D hover。
 * 断言：7D 显示日期 + hh:mm AM/PM；30D 只显示日期、不含时刻；两档都显示精确值。
 * 安全/清理：确定性只读 /info mock，无写操作。
 */
test("Portfolio 图表显示 Y 轴并在 hover 时按时间窗展示时间与精确值", async ({ page }) => {
  await page.goto("/en-US/portfolio");

  const chart = page.getByTestId("portfolio-history-chart");
  await expect(chart).toBeVisible();

  const yAxisTicks = chart.locator(".recharts-cartesian-axis-tick-value");
  await expect(yAxisTicks.first()).toBeVisible();
  expect(await yAxisTicks.count()).toBeGreaterThanOrEqual(3);

  const card = page.getByTestId("portfolio-chart-card");
  const tooltip = page.getByRole("tooltip");

  await card.getByRole("tab", { name: "7D", exact: true }).click();
  await chart.hover({ position: { x: 260, y: 110 } });
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("$1,100.00");
  await expect(tooltip).toContainText("Aug 18, 2026");
  await expect(tooltip).toContainText(/\d{2}:\d{2} (AM|PM)/);
  await expect(chart.locator(".recharts-tooltip-cursor")).toHaveAttribute("d", /^M.+L.+$/);

  await card.getByRole("tab", { name: "30D", exact: true }).click();
  await chart.hover({ position: { x: 260, y: 110 } });
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("$1,234.56");
  await expect(tooltip).toContainText("Aug 18, 2026");
  await expect(tooltip).not.toContainText(/\d{2}:\d{2} (AM|PM)/);
});

test.describe("移动端 Portfolio 图表", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("触摸后保留 tooltip，并正确显示负数轴刻度", async ({ page }) => {
    await page.goto("/en-US/portfolio");

    const card = page.getByTestId("portfolio-chart-card");
    await card.getByRole("tab", { name: "PNL", exact: true }).click();
    await card.getByRole("tab", { name: "24h", exact: true }).click();

    const chart = page.getByTestId("portfolio-history-chart");
    const yAxisTicks = chart.locator(".recharts-cartesian-axis-tick-value");
    await expect(yAxisTicks.filter({ hasText: "-" }).first()).toBeVisible();

    await chart.tap({ position: { x: 185, y: 110 } });

    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("-$42.50");
    await expect(tooltip).toContainText(/\d{2}:\d{2} (AM|PM)/);
    // 24h 窗只显示时刻（SIGLA-1285），不带年份
    await expect(tooltip).not.toContainText("2026");
    await expect(chart.locator(".recharts-tooltip-cursor")).toHaveAttribute("d", /^M.+L.+$/);
  });
});
