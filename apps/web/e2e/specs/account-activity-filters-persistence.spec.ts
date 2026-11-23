import { expect, test } from "../fixtures/test";
import { chooseFromOverlay as choose } from "../helpers";

const PREFERENCES_KEY = "sigla-account-activity-preferences-v1";

/**
 * 场景：五张账户活动表各自持久化筛选偏好，并跨刷新、tab 与交易 surface 保持。
 * 前置：确定性基线打开 ETH perp 交易页。
 * 动作：分别设置 Balances / Open Orders / Trade History / Funding / Order History 控件。
 * 断言：versioned localStorage contract 正确，刷新、切 tab、切到 spot 后控件仍回显。
 * 安全/清理：只读密闭网 mock；仅写浏览器 localStorage，无真实交易或外部写入。
 */
test("账户活动筛选按表持久化，并跨刷新与交易 surface 保持", async ({ page }) => {
  await page.goto("/en-US/trade/ETH");

  await page.getByTestId("tab-balances").click();
  await choose(page, "account-activity-balances-asset", "account-activity-balances-asset-active");
  await page.getByTestId("hide-small-balances").click();

  await page.getByTestId("tab-orders").click();
  await choose(page, "account-activity-open-orders-type", "account-activity-open-orders-type-spot");
  await choose(
    page,
    "account-activity-open-orders-market",
    "account-activity-open-orders-market-active",
  );

  await page.getByTestId("tab-trade-history").click();
  await choose(
    page,
    "account-activity-trade-history-role",
    "account-activity-trade-history-role-maker",
  );
  await page.getByTestId("account-activity-trade-history-aggregate").click();

  await page.getByTestId("tab-funding-history").click();
  await choose(
    page,
    "account-activity-funding-history-side",
    "account-activity-funding-history-side-sell",
  );

  await page.getByTestId("tab-order-history").click();
  await choose(
    page,
    "account-activity-order-history-market",
    "account-activity-order-history-market-active",
  );

  const stored = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "null"),
    PREFERENCES_KEY,
  );
  expect(stored).toMatchObject({
    version: 1,
    tables: {
      // Hide Small 默认开（SIGLA-1250），上面点了一次 ⇒ 关
      balances: { asset: "active", hideSmallBalances: false, ordering: null },
      openOrders: { type: "spot", market: "active", ordering: null },
      tradeHistory: { role: "maker", aggregate: false, ordering: null },
      fundingHistory: { side: "sell", ordering: null },
      orderHistory: { market: "active", ordering: null },
    },
  });

  await page.reload();
  await expect(page.getByTestId("account-activity-order-history-market")).toHaveAttribute(
    "data-value",
    "active",
  );

  await page.getByTestId("tab-balances").click();
  await expect(page.getByTestId("account-activity-balances-asset")).toHaveAttribute(
    "data-value",
    "active",
  );
  await expect(page.getByTestId("hide-small-balances")).toHaveAttribute("data-state", "unchecked");

  await page.getByTestId("tab-trade-history").click();
  await expect(page.getByTestId("account-activity-trade-history-role")).toHaveAttribute(
    "data-value",
    "maker",
  );
  // 默认开（官方口径），spec 里点了一次关掉，刷新后应仍是关
  await expect(page.getByTestId("account-activity-trade-history-aggregate")).toHaveAttribute(
    "data-state",
    "unchecked",
  );

  await page.getByTestId("tab-funding-history").click();
  await expect(page.getByTestId("account-activity-funding-history-side")).toHaveAttribute(
    "data-value",
    "sell",
  );

  await page.goto("/en-US/trade/PURR/USDC");
  await page.getByTestId("tab-orders").click();
  await expect(page.getByTestId("account-activity-open-orders-type")).toHaveAttribute(
    "data-value",
    "spot",
  );
  await expect(page.getByTestId("account-activity-open-orders-market")).toHaveAttribute(
    "data-value",
    "active",
  );
});
