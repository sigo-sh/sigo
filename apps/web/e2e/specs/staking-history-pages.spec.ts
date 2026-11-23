import { expect, test } from "../fixtures/test";

/**
 * 场景：Reward / Action 的真 View All 与独立只读历史页（SIGLA-1330）。
 * 前置：入库 TradingReady 身份；30条历史由已登记HL网络边界返回，真实投影/排序/路由运行。
 * 断言：无偏好直访默认 Time 降序，内嵌排序与全页共享；原列/默认25/四尺寸、改尺寸回首页、Earn active。
 * 安全：密闭网阻断真实HL；staking写请求即在mock边界抛错，行点击无弹窗/导航。
 */
const rewards = Array.from({ length: 30 }, (_, i) => ({
  time: 1_700_000_000_000 + i * 1000,
  source: "delegation",
  totalAmount: `0.${String(i).padStart(3, "0")}`,
}));
let stakingWriteCount = 0;
test.use({
  hlMock: {
    info: {
      delegatorRewards: () => rewards,
      delegatorHistory: () =>
        rewards.map((reward, i) => ({
          time: reward.time,
          hash: `history-${i}`,
          delta: { cDeposit: { amount: reward.totalAmount } },
        })),
    },
    exchange: (action) => {
      if (["cDeposit", "cWithdraw", "tokenDelegate"].includes(action.type ?? "")) {
        stakingWriteCount += 1;
        throw new Error("只读历史流程禁止staking写请求");
      }
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test.beforeEach(() => {
  stakingWriteCount = 0;
});

for (const scenario of [
  {
    path: "rewardHistory",
    title: "Staking Reward History",
    columns: ["Time", "Source", "Amount"],
    amountHeader: "Amount",
    amountColumn: 2,
    latestAmount: "0.02900000",
    smallestAmount: "0.00000000",
  },
  {
    path: "actionHistory",
    title: "Staking Action History",
    columns: ["Time", "Action", "Validator", "Amount Change", "Transfer Countdown"],
    amountHeader: "Amount Change",
    amountColumn: 3,
    latestAmount: "0.029",
    smallestAmount: "0",
  },
]) {
  test(`${scenario.title} 直访默认排序、真入口共享排序与独立分页`, async ({ page }) => {
    await page.goto(`/en-US/staking/${scenario.path}`);
    await expect(page).toHaveURL(`/en-US/staking/${scenario.path}`);
    await expect(page.getByRole("heading", { name: scenario.title, exact: true })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Time", exact: true })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    await expect(
      page.getByRole("row").nth(1).getByRole("cell").nth(scenario.amountColumn),
    ).toHaveText(scenario.latestAmount);

    await page.goto("/en-US/staking");
    await page.getByRole("tab", { name: scenario.title, exact: true }).click();
    await expect(page.getByRole("row")).toHaveCount(26);
    await page.getByRole("button", { name: scenario.amountHeader, exact: true }).click();
    await expect(
      page.getByRole("columnheader", { name: scenario.amountHeader, exact: true }),
    ).toHaveAttribute("aria-sort", "ascending");
    const viewAll = page.getByRole("link", { name: "View All", exact: true });
    await expect(viewAll).toHaveAttribute("href", `/en-US/staking/${scenario.path}`);
    await viewAll.click();
    await expect(page).toHaveURL(`/en-US/staking/${scenario.path}`);
    await expect(page.getByRole("heading", { name: scenario.title, exact: true })).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveText(scenario.columns);
    // SIGLA-1323：全页与内嵌表共享排序偏好，镜像官方 localStorage 键。
    await expect(
      page.getByRole("columnheader", { name: scenario.amountHeader, exact: true }),
    ).toHaveAttribute("aria-sort", "ascending");
    await expect(
      page.getByRole("row").nth(1).getByRole("cell").nth(scenario.amountColumn),
    ).toHaveText(scenario.smallestAmount);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
    await expect(page.getByLabel("Statistics window")).toHaveCount(0);
    // vaults / staking 收编进 Earn 一级项（ADR-0214 §2），子页高亮归 Earn。
    await expect(page.getByTestId("nav-earn")).toHaveAttribute("aria-current", "page");
    const size = page.getByLabel("Rows per page");
    await expect(size).toHaveValue("25");
    await expect(size.getByRole("option")).toHaveText(["5", "10", "25", "50"]);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText("26-30 of 30", { exact: true })).toBeVisible();
    await size.selectOption("50");
    await expect(page.getByRole("row")).toHaveCount(31);
    await expect(page.getByText("1-30 of 30", { exact: true })).toBeVisible();
    await size.selectOption("5");
    await expect(page.getByRole("row")).toHaveCount(6);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText("6-10 of 30", { exact: true })).toBeVisible();
    await size.selectOption("10");
    await expect(page.getByRole("row")).toHaveCount(11);
    await expect(page.getByText("1-10 of 30", { exact: true })).toBeVisible();
    await page.getByRole("row").nth(1).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(`/en-US/staking/${scenario.path}`);
    await page.goto(`/en-US/staking/${scenario.path}`);
    await expect(page.getByRole("heading", { name: scenario.title, exact: true })).toBeVisible();
    await expect(size).toHaveValue("25");
    expect(stakingWriteCount).toBe(0);
  });
}
