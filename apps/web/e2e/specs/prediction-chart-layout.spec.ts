import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/prediction";
import { CRYPTO_SURFACE_EVENTS, SETTLED_UPDOWN_EVENT } from "../mocks/predictionMock";

/**
 * 详情图卡的**布局稳定性**（ADR-0065 A-17）。
 *
 * 大佬报的现象：「数据加载中和加载成功后高度不一致，页面会跳动」。实测根因 = 图例行只在
 * 3–4 条线时才出，占位却恒 260 ⇒ 数据落地瞬间整块下移 `260 → 284.75`（**24.75px，带亚像素**）。
 *
 * 🔴 **两个抖动源，两条独立的闸**（A-15 已经踩过一次：一条闸盖不住两个）：
 *  1. **同一面、数据落地前后**——闸① `pending vs loaded`。
 *  2. **模式与模式之间**（1 线 / 3 线 / 空态 / updown 三档）——闸②。闸① 盖不住它：① 比的是同一个
 *     market 的前后两刻，换 kind、换线数就出界了。
 *
 * 🔴 **闸① 刻意量整张卡，不量 `chart-box`**：`ChartBox` 用内联 `height` 钉死自己，量它等于
 * 「问常量等不等于常量」——图例算错、SVG 溢出、卡照样在跳，那种闸也会绿。卡高才是用户看见的后果。
 * 闸② 量 `chart-box` 是另一件事：它守的是**契约本身**（分支必须在恒高框里 + 内容不溢出），
 * 故除了高度还断言 `scrollHeight <= clientHeight`——只比高度的话，撑破框的 SVG 抓不到。
 *
 * 🔴 **一律不 `Math.round`、不给容差**：亚像素也是跳，而 round 恰好把 0.75 / 0.25px 这种藏起来
 * （A-15 时 review 抓出过这个假绿）。
 */

/** 图区外框的恒定高度（px）——`CHART_BOX_HEIGHT` 的契约值，源码改了这里要一起红。 */
const BOX_HEIGHT = 285;

const MULTI_URL = "/en-US/prediction/markets/who-wins-the-election";
const BINARY_URL = "/en-US/prediction/markets/will-btc-hit-100k";
const UPDOWN_URL = "/en-US/prediction/markets/btc-up-or-down-today";

/**
 * 卡住 `/batch-prices-history`，把 pending 态**拉长到可测**——真实网络下它只活几百毫秒，
 * 抓不到就等于没测。返回的函数放行请求。
 *
 * 后注册的 route 先执行 ⇒ 本 handler 在 fixture 的 mock 之前，`fallback()` 把请求交还给它，
 * 响应体不必在这里复制一份。
 */
async function holdPriceHistory(page: Page): Promise<() => void> {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/batch-prices-history/, async (route) => {
    await gate;
    await route.fallback();
  });
  return () => release();
}

/** 整张顶卡的高度——「页面跳不跳」的直接后果，且不是任何一个内联常量的复读。 */
async function cardHeight(page: Page): Promise<number> {
  const card = page.getByTestId("detail-chart-card");
  await expect(card).toBeVisible();
  return (await card.boundingBox())!.height;
}

/** 图区外框：高度 + 内容有没有撑破它。 */
async function boxMetrics(page: Page): Promise<{ height: number; overflow: number }> {
  const box = page.getByTestId("chart-box");
  await expect(box).toBeVisible();
  const height = (await box.boundingBox())!.height;
  const overflow = await box.evaluate((el) => el.scrollHeight - el.clientHeight);
  return { height, overflow };
}

test.describe("闸①：同一面，数据落地前后不跳", () => {
  test("🔴 multi（3 线 ⇒ 加载后会长出图例行）：pending 与 loaded 的**卡高**全等", async ({
    page,
  }) => {
    const release = await holdPriceHistory(page);

    await page.goto(MULTI_URL);

    // pending 态：图还没到，占位在位（**不是**空态——空态是「取回来了、就是没有」）
    await expect(page.getByTestId("chart-pending")).toBeVisible();
    const pending = await cardHeight(page);

    release();

    // loaded 态：图例行 + 曲线都上屏了
    await expect(page.getByTestId("probability-chart")).toBeVisible();
    await expect(page.getByTestId("chart-pending")).toBeHidden();
    const loaded = await cardHeight(page);

    expect(loaded, `数据落地瞬间卡高变了：${pending} → ${loaded}`).toBe(pending);
  });

  /**
   * 加载中**不许**说「没有历史」——那是空态的话。这条与上面的高度闸是两件事：高度钉住了，
   * 文案照样可以在说谎（改动前屏上就是这样：数据没到却写着 No price history available）。
   */
  test("🔴 加载中显示的是加载态，不是「无历史」空态", async ({ page }) => {
    const release = await holdPriceHistory(page);

    await page.goto(MULTI_URL);

    await expect(page.getByTestId("chart-pending")).toBeVisible();
    await expect(page.getByText("No price history available.")).toBeHidden();

    release();
    await expect(page.getByTestId("probability-chart")).toBeVisible();
  });
});

test.describe("闸②：模式与模式之间恒高 + 内容不溢出", () => {
  test("multi（3 线，图例档）", async ({ page }) => {
    await page.goto(MULTI_URL);
    await expect(page.getByTestId("probability-chart")).toBeVisible();
    expect(await boxMetrics(page)).toEqual({ height: BOX_HEIGHT, overflow: 0 });
  });

  test("binary（1 线，裸图档，无图例）", async ({ page }) => {
    await page.goto(BINARY_URL);
    await expect(page.getByTestId("probability-chart")).toBeVisible();
    expect(await boxMetrics(page)).toEqual({ height: BOX_HEIGHT, overflow: 0 });
  });
});

test.describe("闸②：空态也恒高", () => {
  // 每腿回空点集 ⇒ 取回来了、就是没有（**已 loaded 的空态**，不走重试等待）
  test.use({ predictionMock: { priceHistory: { history: [] } } });

  test("无历史空态", async ({ page }) => {
    await page.goto(MULTI_URL);
    await expect(page.getByText("No price history available.")).toBeVisible();
    expect(await boxMetrics(page)).toEqual({ height: BOX_HEIGHT, overflow: 0 });
  });
});

test.describe("闸②：updown 两档同高（切档也不跳）", () => {
  test.use({ predictionMock: { events: CRYPTO_SURFACE_EVENTS } });

  test("Price 档", async ({ page }) => {
    await page.goto(`${UPDOWN_URL}?view=price`);
    await expect(page.getByTestId("underlying-price-chart")).toBeVisible();
    expect(await boxMetrics(page)).toEqual({ height: BOX_HEIGHT, overflow: 0 });
  });

  test("Prob 档", async ({ page }) => {
    await page.goto(`${UPDOWN_URL}?view=prob`);
    await expect(page.getByTestId("probability-chart")).toBeVisible();
    expect(await boxMetrics(page)).toEqual({ height: BOX_HEIGHT, overflow: 0 });
  });
});

test.describe("闸②：已结算冷加载的 Outcome 卡也在同一个框里", () => {
  /**
   * 第五个分支——本轮它的高度契约从 `min-h-[200px]` 改成了 `h-full`（归盒子管）。
   * 🔴 少了这条，「五处全等」就只是 ADR 里的一句话：**要求为哪一态存在，e2e 就得跑到哪一态**。
   * 它也是最可能溢出的那一档（图标 + 三格读数 + 区间行，内容最多）。
   */
  test.use({
    predictionMock: { events: [SETTLED_UPDOWN_EVENT], cryptoWindowPhase: "settled" },
  });

  test("Outcome 卡（Price 档，已结算）", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-up-or-down-settled?view=price");
    await expect(page.getByTestId("window-outcome-card")).toBeVisible();
    expect(await boxMetrics(page)).toEqual({ height: BOX_HEIGHT, overflow: 0 });
  });
});
