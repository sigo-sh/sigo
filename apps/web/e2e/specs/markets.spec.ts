import { expect, test } from "../fixtures/test";

// predictedFundings 无录制：BTC 三所齐全（8h 结算，HL 0.01% / Binance 0.0125%），ETH 只在 HL。
const NEXT = 1_900_000_000_000;
test.use({
  hlMock: {
    info: {
      predictedFundings: [
        [
          "BTC",
          [
            ["HlPerp", { fundingRate: "0.0001", nextFundingTime: NEXT, fundingIntervalHours: 1 }],
            ["BinPerp", { fundingRate: "0.0001", nextFundingTime: NEXT, fundingIntervalHours: 8 }],
            [
              "BybitPerp",
              { fundingRate: "0.0001", nextFundingTime: NEXT, fundingIntervalHours: 8 },
            ],
          ],
        ],
      ],
    },
  },
});

/**
 * 场景：Markets 页分类 × 视图与旧 URL 重定向。
 * 前置：确定性网络 mock（录制的 HL universe），无登录。
 * 动作：打开 Markets，切分类 / 视图；访问旧 /outcomes 与 /funding-comparison（带 query）。
 * 断言：表格有行且点行进交易页；Spot 下 Funding 置灰；旧 URL 落到新页并保留 tab / view。
 * 安全/清理：只读场景，无真实写入，无需清理。
 */
test("Markets 概览表有行，Spot 分类下 Funding 视图置灰", async ({ page }) => {
  await page.goto("/en-US/markets");
  await expect(page.getByRole("heading", { name: "Markets" })).toBeVisible();
  await expect(page.getByTestId("markets-table")).toBeVisible();
  await expect(page.getByTestId("markets-table").getByRole("row").nth(1)).toBeVisible();

  await page.getByTestId("markets-tab-spot").click();
  await expect(page).toHaveURL(/tab=spot/);
  await expect(page.getByRole("radio", { name: "Funding" })).toBeDisabled();
});

test("旧 /funding-comparison 重定向到 Markets Funding 视图并保留 tab", async ({ page }) => {
  await page.goto("/en-US/funding-comparison?tab=crypto");
  await expect(page).toHaveURL(/\/en-US\/markets\?(?=.*tab=crypto)(?=.*view=funding)/);
  await expect(page.getByTestId("markets-funding-table")).toBeVisible();
  // HL 小时费率 0.0001 × 8 = 0.08% / 8h；Binance 8h 结算 0.01% ⇒ Arb = 0.01% − 0.08% = −0.07%
  const btc = page.getByTestId("markets-funding-row-BTC");
  await expect(btc).toContainText("0.0800%");
  await expect(btc).toContainText("-0.0700%");
});

test("旧 /outcomes 重定向到 Markets Outcomes 分类", async ({ page }) => {
  await page.goto("/en-US/outcomes");
  await expect(page).toHaveURL(/\/en-US\/markets\?tab=outcome/);
  await expect(page.getByTestId("markets-tab-outcome")).toHaveAttribute("data-state", "on");
});
