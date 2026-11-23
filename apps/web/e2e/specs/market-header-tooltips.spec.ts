import { expect, test } from "../fixtures/test";

/**
 * 场景：桌面端连续查看永续行情条的四个说明 tooltip。
 * 前置：确定性 HL 行情基线，Funding 倒计时每秒更新。
 * 动作：依次 hover Mark、Oracle、Open Interest、Funding，等待倒计时更新后移出并重开。
 * 断言：每次仅显示当前表头对应的官方英文说明；Funding tooltip 不被 rerender 打断。
 * 安全/清理：只读 DOM，不触发任何写请求。
 */
test("行情说明 tooltip 连续 hover 与倒计时更新时保持可靠", async ({ page }) => {
  await page.goto("/en-US/trade/ETH");
  await expect(page.getByTestId("market-header")).toBeVisible();

  const cases = [
    {
      testid: "market-mark-price",
      tooltip:
        "Used for margining, computing unrealized PNL, liquidations, and triggering TP/SL orders",
    },
    {
      testid: "market-oracle-price",
      tooltip:
        "The median of external prices reported by validators, used for computing funding rates",
    },
    {
      testid: "market-open-interest",
      tooltip: "Two sided-open interest: the sum of long and short positions on this contract.",
    },
    {
      testid: "market-funding",
      tooltip:
        "The hourly rate at which longs pay shorts (if negative, shorts pay longs). There are no fees associated with funding, which is a peer-to-peer transfer between users to push prices towards the spot price. See Docs for details.",
    },
  ] as const;

  for (const { testid, tooltip } of cases) {
    await page.getByTestId(testid).hover();
    await expect(page.getByRole("tooltip")).toHaveCount(1);
    await expect(page.getByRole("tooltip")).toHaveText(tooltip);
  }

  const fundingValue = page.getByTestId("market-funding-value");
  let previousFundingValue = await fundingValue.textContent();
  for (let updateCount = 0; updateCount < 3; updateCount += 1) {
    await expect
      .poll(() => fundingValue.textContent(), { timeout: 2_000 })
      .not.toBe(previousFundingValue);
    previousFundingValue = await fundingValue.textContent();
    await expect(page.getByRole("tooltip")).toHaveText(cases[3].tooltip);
  }

  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  await page.getByTestId(cases[3].testid).hover();
  await expect(page.getByRole("tooltip")).toHaveText(cases[3].tooltip);
});
