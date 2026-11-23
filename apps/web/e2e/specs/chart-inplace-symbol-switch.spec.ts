import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 装配层护栏（SIGLA-12 / ADR-0085）：切交易对时 TradingView **常驻单实例**，不重建。
 *
 * 这里只兜「装配不白屏 + 节点身份稳定」这一层：符号解析、叠加层重放、精度就地更新等逻辑
 * 已由 `packages/widgets` 的单测与 hook 测抓住，不在 e2e 重复（ADR-0051 选层）。
 *
 * 身份判据 = 给 DOM 节点打标记再切币：React 若重挂子树、或 hook 若 `remove()` 后
 * `new widget()`，新节点/新 iframe 都不会带着标记 —— 标记还在 == 真的没重建。
 */

const CHART = "trading-view-chart";
const MARK = "data-sigla-mark";

/**
 * 等图表挂到位：容器可见 + TradingView 自己的 iframe 已插入（widget 构造完成）。
 *
 * 容器 testid 只挂在真 widget 上（加载期是 `chart-loading` 占位），所以「可见」这一步
 * 已经包含了符号发布 + lazy chunk 落地 + widget 挂载——冷跑吃不下 5s 默认超时，与 iframe 同档给足。
 */
async function waitChartMounted(page: Page): Promise<void> {
  const chart = page.getByTestId(CHART);
  await expect(chart).toBeVisible({ timeout: 60_000 });
  await expect(chart.locator("iframe")).toBeAttached({ timeout: 60_000 });
}

/** 给图表容器与 TV iframe 打标记。 */
async function stampChart(page: Page): Promise<void> {
  await page.getByTestId(CHART).evaluate((el, mark) => {
    el.setAttribute(mark, "container");
    el.querySelector("iframe")?.setAttribute(mark, "frame");
  }, MARK);
}

/** 标记必须原样存活，且全页只有一份图表（没有并存的第二个实例）。 */
async function expectChartSurvived(page: Page): Promise<void> {
  const chart = page.getByTestId(CHART);
  await expect(chart).toHaveCount(1);
  await expect(chart).toHaveAttribute(MARK, "container");
  await expect(chart.locator("iframe")).toHaveAttribute(MARK, "frame");
}

/** 经交易对选择器切币（搜索过滤后再点行——列表是虚拟滚动的，不搜索目标行可能没渲染）。 */
async function selectSymbol(page: Page, keyword: string, rowCoin: string): Promise<void> {
  await page.getByTestId("market-symbol-trigger").click();
  await page.getByTestId("symbol-selector-search").fill(keyword);
  await page.getByTestId(`symbol-row-${rowCoin}`).click();
}

/**
 * 场景：同 kind 切币（perp BTC → perp ETH）。
 * 前置：确定性 fixture 的 perp universe + 默认已登录可交易。
 * 动作：打开 BTC 交易页，给图表容器/iframe 打标记，经选择器切到 ETH。
 * 断言：市场头换成 ETH；带标记的同一容器与同一 iframe 仍在；下单面板不白屏。
 * 安全/清理：全程密闭网 mock，无写入，无需清理。
 */
test("perp → perp 切币：图表容器与 TV iframe 同一节点存活", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await waitChartMounted(page);
  await stampChart(page);

  await selectSymbol(page, "ETH", "ETH");

  await expect(page.getByTestId("market-display-name")).toHaveText("ETH-USDC");
  await expectChartSurvived(page);
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
});

/**
 * 场景：跨 kind 切换（perp BTC → spot PURR/USDC）。
 * 前置：同上，另需 spot universe（确定性 fixture 提供 PURR/USDC）。
 * 动作：打开 BTC 交易页打标记，经选择器主 tab 切到 Spot 再选 PURR/USDC。
 * 断言：spot 专属下单表单在场；图表容器与 iframe 仍是打过标记的那一个。
 * 安全/清理：全程密闭网 mock，无写入，无需清理。
 */
test("perp → spot 跨 kind 切换：图表实例跨 kind 保活", async ({ page }) => {
  await page.goto("/en-US/trade/BTC");
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await waitChartMounted(page);
  await stampChart(page);

  await page.getByTestId("market-symbol-trigger").click();
  await page.getByTestId("market-tab-spot").click();
  await page.getByTestId("symbol-selector-search").fill("PURR");
  await page.getByTestId("symbol-row-PURR/USDC").click();

  // 先等 spot 槽位真的换过来（正向信号），再核图表身份
  await expect(page.getByTestId("spot-order-form")).toBeVisible();
  await expect(page.getByTestId("market-display-name")).toHaveText("PURR/USDC");
  await expectChartSurvived(page);
});

/**
 * 场景：跨 kind 切换（outcome → perp BTC）。
 * 前置：fixture 提供 May CPI outcome 档位（与 `outcomes.spec.ts` 同一 slug）。
 * 动作：直接打开该 outcome 交易页打标记，经选择器切回 perp BTC。
 * 断言：perp 下单面板在场；图表容器与 iframe 仍是打过标记的那一个。
 * 安全/清理：全程密闭网 mock，无写入，无需清理。
 */
test("outcome → perp 跨 kind 切换：图表实例跨 kind 保活", async ({ page }) => {
  await page.goto("/en-US/trade/may-cpi-year-over-year-below-43-yes");
  await expect(page.getByTestId("market-header")).toBeVisible();
  await waitChartMounted(page);
  await stampChart(page);

  await selectSymbol(page, "BTC", "BTC");

  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await expect(page.getByTestId("market-display-name")).toHaveText("BTC-USDC");
  await expectChartSurvived(page);
});
