import { expect, test } from "../fixtures/test";

test.use({ viewport: { width: 390, height: 844 } });

/**
 * 场景：移动端永续行情头复用官方金额与分隔符口径。
 * 前置：确定性 HL 行情基线，390×844 移动视口。
 * 动作：打开 BTC 交易页并展开行情详情。
 * 断言：24h Change 使用斜杠，Volume/OI 带 `$`，Funding 与倒计时之间没有斜杠。
 * 安全/清理：只读行情并展开详情，不触发任何写请求。
 */
test("移动端永续行情头展示官方金额与分隔符口径", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");

  await expect(page.getByTestId("mobile-market-header")).toBeVisible();
  await expect(page.getByTestId("market-24h-change")).toHaveText(/^[-+]?\S+ \/ [-+]?\S+%$/);

  await page.getByTestId("mobile-market-header-toggle").click();
  await expect(page.getByTestId("mobile-market-header-details")).toBeVisible();
  await expect(page.getByTestId("market-24h-volume-value")).toHaveText(/^\$/);
  await expect(page.getByTestId("market-open-interest-value")).toHaveText(/^\$/);
  // 费率与倒计时的间隔是 CSS 外边距（`FundingStatValue`），文本里没有空格；这里只钉「无斜杠」。
  await expect(page.getByTestId("market-funding-value")).toHaveText(
    /^-?\d+\.\d{4}%\s*\d{2}:\d{2}:\d{2}$/,
  );
});
