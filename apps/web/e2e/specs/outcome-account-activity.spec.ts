import { expect, test } from "../fixtures/test";
import { chooseFromOverlay } from "../helpers";

const EXPECTED_TAB_TEST_IDS = [
  "tab-balances",
  "tab-positions",
  "tab-outcomes",
  "tab-orders",
  "tab-twap",
  "tab-chase",
  "tab-trade-history",
  "tab-funding-history",
  "tab-order-history",
];

/**
 * 场景：perp / spot / outcome 三种 trade surface 共用 9-tab 账户活动面板。
 * 前置：确定性 recording 的测试账户没有 outcome token 持仓。
 * 断言：Outcomes 固定第三且无 count；空态保留过滤器与 8 列表头。
 * 安全：密闭网只读，无真实写入。
 */
test("三种 trade surface 显示 Outcomes tab 与完整空态", async ({ page }) => {
  for (const path of [
    "/en-US/trade/ETH",
    "/en-US/trade/PURR/USDC",
    "/en-US/trade/may-cpi-year-over-year-below-43-yes",
  ]) {
    await page.goto(path);
    const tabs = page.getByTestId("account-activity-tab-list").getByRole("tab");
    await expect(tabs).toHaveCount(9);
    expect(await tabs.evaluateAll((items) => items.map((item) => item.dataset["testid"]))).toEqual(
      EXPECTED_TAB_TEST_IDS,
    );
    await expect(page.getByTestId("tab-outcomes").locator("span")).toHaveCount(0);
  }

  await page.getByTestId("tab-outcomes").click();
  await expect(page.getByTestId("outcome-side")).toHaveAttribute("data-value", "all");
  await expect(page.getByTestId("outcome-market")).toHaveAttribute("data-value", "all");
  await expect(page.getByRole("columnheader")).toHaveCount(8);
  await expect(page.getByTestId("outcomes-empty")).toBeVisible();
});

test.describe("有 outcome 持仓", () => {
  test.use({
    hlMock: {
      info: {
        allMids: {
          "#102180": "0.62",
          "#102181": "0.38",
          "#102250": "0.55",
          "#102251": "0.45",
        },
        spotClearinghouseState: {
          balances: [
            { coin: "+102180", total: "20", hold: "2", entryNtl: "8" },
            { coin: "+102181", total: "30", hold: "0", entryNtl: "18" },
            // 10218 与 10219 同属 May CPI question，Market 过滤器按 question 合并（SIGLA-1452）；
            // 第三条取 standalone 的 June Fed（10225），两个市场才分得开。
            { coin: "+102250", total: "25", hold: "0", entryNtl: "10" },
          ],
        },
      },
    },
  });

  test("Side/Market 独立组合过滤，Close All 只包含可见 rows", async ({ page }) => {
    await page.goto("/en-US/trade/ETH");
    await page.getByTestId("tab-outcomes").click();

    await expect(page.locator('tr[id^="outcome-position-"]')).toHaveCount(3);
    await chooseFromOverlay(page, "outcome-side", "outcome-side-no");
    await expect(page.locator("#outcome-position-102181")).toBeVisible();
    await expect(page.locator("#outcome-position-102180")).toHaveCount(0);

    await chooseFromOverlay(page, "outcome-market", "outcome-market-market:question:820");
    await expect(page.locator('tr[id^="outcome-position-"]')).toHaveCount(1);

    await chooseFromOverlay(page, "outcome-side", "outcome-side-yes");
    await expect(page.locator("#outcome-position-102180")).toBeVisible();
    await expect(page.locator("#outcome-position-102250")).toHaveCount(0);

    await page.getByTestId("outcomes-close-all").click();
    await expect(
      page.getByTestId("outcomes-close-all-dialog").getByText(/1 visible outcome position/),
    ).toBeVisible();
  });
});
