import { expect, test } from "../fixtures/test";
import { installBotThreadMock } from "../mocks/botThreadMock";
import {
  installStrategyMock,
  MOCK_DEPLOYMENT_ID,
  MOCK_LIVE_DEPLOYMENT_ID,
  MOCK_SCRIPT_ID,
} from "../mocks/strategyMock";

/**
 * 策略页 → 部署页的装配旅程（SIGLA-1881 / SIGLA-1882）：整页不白屏、各区块装得起来、代码收在 ⋯ 里、部署行进部署页；实盘部署页
 * 的成交与交易按 HL 实收结算（SIGLA-2054）。交易页 → 部署页（SIGLA-2055）：该币有实盘部署在跑时下单表单上方的提示链到部署页。
 * 后端是确定性 mock：users 会话 + Bot 读面（`botThreadMock`，没有 Bot）+ strategy 读面（`strategyMock`，一条策略、一个模拟部署、
 * 一个实盘部署）。只验装配，不验数字口径（那在 `contexts/strategy` 的单测里）。
 */

test.describe("策略页 → 部署页", () => {
  test.beforeEach(async ({ page }) => {
    // 登录后全局布局会连社交收件箱的 WS；与本旅程无关，认领下来保持静默
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    // 会话列表的群头拉取（SIGLA-2290）同样与本旅程无关：收件箱里没有群
    await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
      route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
    );
    await installBotThreadMock(page, { bots: [] });
    await installStrategyMock(page);
  });

  test("策略页装得起来：运行表现、How it trades、版本、回测；页面上不出现代码", async ({
    page,
  }) => {
    await page.goto(`/en-US/strategies/${MOCK_SCRIPT_ID}`);
    await expect(page.getByTestId("strategy-page")).toBeVisible();
    await expect(page.getByRole("heading", { name: "RSI reversion" })).toBeVisible();
    await expect(page.getByTestId("strategy-running-performance")).toBeVisible();
    await expect(page.getByTestId("strategy-how-it-trades")).toContainText("RSI length");
    await expect(page.getByTestId("strategy-versions")).toContainText("v2");
    await expect(page.getByTestId("strategy-backtests")).toContainText("+18.42%");
    await expect(page.getByText("ta.rsi(close, length)")).toHaveCount(0);

    // 代码只在 ⋯ → View code 里
    await page.getByTestId("strategy-more").click();
    await page.getByTestId("strategy-view-code").click();
    await expect(page.getByTestId("strategy-code-dialog")).toContainText("ta.rsi(close, length)");
  });

  test("点部署行进部署页，部署页装得起来", async ({ page }) => {
    await page.goto(`/en-US/strategies/${MOCK_SCRIPT_ID}`);
    await page.getByTestId("strategy-run-row").first().click();
    await expect(page).toHaveURL(
      new RegExp(`/strategies/${MOCK_SCRIPT_ID}/deployments/${MOCK_DEPLOYMENT_ID}$`),
    );
    await expect(page.getByTestId("strategy-deployment-page")).toBeVisible();
    await expect(page.getByTestId("strategy-deployment-page")).toContainText("RSI reversion");
    await expect(page.getByTestId("strategy-deployment-page")).toContainText("Running");
  });

  test("实盘部署页：成交标出暂记手续费与部分成交，交易按 HL 实收手续费算净盈亏（SIGLA-2054）", async ({
    page,
  }) => {
    await page.goto(`/en-US/strategies/${MOCK_SCRIPT_ID}/deployments/${MOCK_LIVE_DEPLOYMENT_ID}`);
    await expect(page.getByTestId("strategy-deployment-page")).toBeVisible();

    // Trades：平仓回执对上实收后，手续费 3.76 + 2.09、净盈亏 +80.48
    const trade = page.getByRole("table", { name: "Trades" }).getByRole("row").nth(1);
    await expect(trade).toContainText("5.85");
    await expect(trade).toContainText("+80.48");

    await page.getByTestId("deployment-tab-fills").click();
    const fills = page.getByTestId("fill-row");
    await expect(fills).toHaveCount(3);
    // 最新一笔回执还没对账：两列手续费都标暂记
    await expect(fills.nth(0).getByTestId("fill-hl-fee")).toHaveText("0.00*");
    await expect(fills.nth(0).getByTestId("fill-builder-fee")).toHaveText("0.00*");
    await expect(fills.nth(0).getByTestId("fill-partial")).toHaveCount(0);
    // 交易所上触发的止盈：本来就是实收
    await expect(fills.nth(1).getByTestId("fill-hl-fee")).toHaveText("1.90");
    // IOC 只成交了一部分：Partial + 成交量与下单量，手续费取实收
    await expect(fills.nth(2).getByTestId("fill-partial")).toBeVisible();
    await expect(fills.nth(2).getByTestId("fill-size")).toContainText("0.038");
    await expect(fills.nth(2).getByTestId("fill-size")).toContainText("0.041");
    await expect(fills.nth(2).getByTestId("fill-hl-fee")).toHaveText("1.86");
    await expect(fills.nth(2).getByTestId("fill-builder-fee")).toHaveText("1.03");
  });
});

test.describe("交易页 → 部署页（SIGLA-2055）", () => {
  test.beforeEach(async ({ page }) => {
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
      route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
    );
    await installBotThreadMock(page, { bots: [] });
    await installStrategyMock(page);
  });

  test("交易页：该币有实盘部署在跑时提示手动交易会干扰策略，点进部署页；别的币不提示（SIGLA-2055）", async ({
    page,
  }) => {
    await page.goto("/en-US/trade/BTC");
    const hint = page.getByTestId("trade-live-strategy-hint");
    await expect(hint).toBeVisible();
    await expect(hint).toContainText("BTC");
    await expect(page.getByTestId("create-order-panel")).toBeVisible();

    await hint.getByRole("link").click();
    await expect(page).toHaveURL(
      new RegExp(`/strategies/${MOCK_SCRIPT_ID}/deployments/${MOCK_LIVE_DEPLOYMENT_ID}$`),
    );

    await page.goto("/en-US/trade/ETH");
    await expect(page.getByTestId("create-order-panel")).toBeVisible();
    await expect(page.getByTestId("trade-live-strategy-hint")).toHaveCount(0);
  });
});
