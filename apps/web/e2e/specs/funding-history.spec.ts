import { expect, test } from "../fixtures/test";

const FUNDING_ROW = {
  time: Date.UTC(2026, 5, 10, 10),
  delta: {
    coin: "BTC",
    usdc: "-0.039",
    szi: "0.001",
    fundingRate: "0.00024",
  },
};

test.use({
  hlMock: {
    info: {
      userFunding: [FUNDING_ROW],
    },
  },
});

/**
 * 场景：REST funding DTO 经 FundingEvent 投影到账户活动表。
 * 前置：fixture 注入 BTC 多头付款记录。
 * 动作：打开 BTC 交易页并切换到 Funding History。
 * 断言：币种、方向、USDC 收付符号和小数转百分比费率正确。
 * 安全/清理：只读场景使用密闭网 mock，无真实写入，无需清理。
 */
test("Funding History 渲染币种、方向、付款金额与百分比费率", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");
  await page.getByRole("tab", { name: "Funding History" }).click();

  const row = page
    .getByRole("row")
    // Market 单元格是「切到该市场」按钮，单元格可访问名随之变成按钮的 aria-label。
    .filter({ has: page.getByRole("button", { name: "Switch to BTC", exact: true }) });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell").nth(1)).toHaveText("BTC");
  await expect(row.getByRole("cell").nth(2)).toHaveText("0.00100 BTC");
  await expect(row.getByRole("cell").nth(3)).toHaveText("Long");
  await expect(row.getByRole("cell").nth(4)).toHaveText("-0.0390 USDC");
  await expect(row.getByRole("cell").nth(5)).toHaveText("0.0240%");
});
