import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/prediction";
import { switchLocaleInPlace } from "../helpers";
import {
  BTC_EVENT,
  CRYPTO_SURFACE_EVENTS,
  DEFAULT_TRENDING_EVENTS,
  ESPORTS_SURFACE_EVENTS,
  RESOLVED_BINARY_EVENT,
  SETTLED_UPDOWN_EVENT,
  TRENDING_GAME_EVENT,
} from "../mocks/predictionMock";

/**
 * prediction 装配旅程（确定性层，ADR-0050/0051；issue 07）。
 *
 * 只有真浏览器能抓这条**跨 provider 装配**：非-HL 数据链（Gamma 发现 + CLOB 图 + Polymarket WS）
 * 穿真实 mapGammaEvent ACL + PolymarketTransport fanout + domain 投影 → 网格 / 详情 / 搜索 / 收藏
 * 全装出来不白屏、图 overlay 与 WS 不崩、locale 切换重渲。低层单测抓不到跨 provider 的整页装配。
 *
 * **本文件只覆盖浏览面（只读）**——写路径与账户面各有其 spec，别往这里塞：
 *   - 下单 / 拒单 / 门态阶梯 → `prediction-order-flow.spec.ts`
 *   - `/prediction/mine` 持仓·挂单·活动 + 充值弹窗 → `prediction-account.spec.ts`
 *
 * ⚠️ 这里曾写着「守 Phase-1 边界」，那条边界**已失效**（2026-07-21）：app 早已跨过 Phase-1，
 * 真单跑通、余额门与授权门都已实现，而那句注释让写路径的零覆盖看起来像是**刻意为之**，
 * 于是三个路由面的盲区一直没人质疑。分文件是为了跑得快、失败定位准，不是范围声明。
 */

const BTC_TITLE = "Will BTC hit $100k by year end?";
const ELECTION_TITLE = "Who wins the presidential election?";
// geopolitics registry surface（ADR-0077 D3）夹具首卡标题——一级分类导航验 surface 装配用。
const GEO_UKRAINE_TITLE = "Ukraine ceasefire holds through 2026?";

test.describe("prediction 装配旅程", () => {
  test("Trending 冷启动：头条横幅 + 网格同时出真实（mock）数据，不白屏", async ({ page }) => {
    await page.goto("/en-US/prediction");

    // 头条 = 精选层首个可渲染的 binary/multi，精选层空则落到成交量层（ADR-0087 D7）——本夹具
    // 不发 `featured`（= 旧 Worker 形态）⇒ 走后一段，按 volume24hr 降序取首个 ⇒ 大选 25M。
    const headline = page.getByTestId("prediction-headline");
    await expect(headline).toBeVisible();
    await expect(headline).toContainText(ELECTION_TITLE);

    // 网格 = 其余可渲染卡（BTC）——headline 已被剔出
    const cards = page.getByTestId("prediction-card");
    await expect(cards).toHaveCount(1);
    await expect(page.getByText(BTC_TITLE)).toBeVisible();
  });

  test("头条**不在网格中重复**——用户可数的不变式", async ({ page }) => {
    await page.goto("/en-US/prediction");
    await expect(page.getByTestId("prediction-headline")).toBeVisible();

    // 大选标题只在横幅里出现一次，网格里一张都没有
    const cards = page.getByTestId("prediction-card");
    await expect(cards).toHaveCount(1);
    await expect(cards.filter({ hasText: ELECTION_TITLE })).toHaveCount(0);

    // 副标题「N markets」= 网格数 + headline，用户可自行清点
    await expect(page.getByText("2 markets · trades settle in pUSD")).toBeVisible();
  });

  test("点卡片 → 详情页概率图 + 下单票据出数据", async ({ page }) => {
    await page.goto("/en-US/prediction");
    await page.getByText(BTC_TITLE).click();

    // 路由进详情（详情迁静态段 /markets/<slug>，ADR-0073）
    await expect(page).toHaveURL(/\/prediction\/markets\/will-btc-hit-100k/);

    // 详情页的只读赔率面板已被**下单票据草稿面**取代（Phase-2a，见 CONTEXT.md §Phase-2a 边界）。
    // 票据无 testid，故断言它真实的可及标签 + 真实 tick 拉出来的限价（¢）——不崩、有数字。
    await expect(page.getByLabel("Limit price in cents")).toBeVisible();
    await expect(page.getByText("¢").first()).toBeVisible();

    // 概率历史图渲染出 svg（CLOB /batch-prices-history mock 数据 → visx ProbabilityChart 装出来不崩）。
    // ⚠️ 详情图是 visx 自渲 svg（`probability-chart`），非 recharts——头条才走 recharts（`.recharts-surface`）。
    await expect(page.getByTestId("probability-chart")).toBeVisible();
  });

  test("搜索结果页按标题过滤 + 无匹配空态 + 横幅让位", async ({ page }) => {
    await page.goto("/en-US/prediction");
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);

    const search = page.getByTestId("prediction-search");
    const headline = page.getByTestId("prediction-headline");

    // 命中搜索 BFF：只剩 BTC 结果行；搜索态下横幅让位（结果不被无关横幅挤占）
    await search.fill("btc");
    const btcResult = page.getByTestId("prediction-search-result").filter({ hasText: BTC_TITLE });
    await expect(btcResult).toHaveCount(1);
    await expect(btcResult).toBeVisible();
    await expect(btcResult).toContainText("$100.0M Vol.");
    await expect(btcResult).toContainText("$5.0M today");
    await expect(btcResult).toContainText("$800K Liq.");
    await expect(headline).toBeHidden();

    // 搜索跨**全部**事件——头条那个市场也搜得到（它已被剔出 Trending 网格）
    await search.fill("presidential");
    const electionResult = page
      .getByTestId("prediction-search-result")
      .filter({ hasText: ELECTION_TITLE });
    await expect(electionResult).toHaveCount(1);
    await expect(electionResult).toBeVisible();

    // 无匹配 → 空态，不白屏
    await search.fill("zzzzz-no-match");
    await expect(page.getByTestId("prediction-search-result")).toHaveCount(0);
    await expect(page.getByTestId("prediction-search-empty")).toBeVisible();

    // 清空 → 回默认视图（横幅归位）
    await page.getByTestId("prediction-search-clear-input").click();
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(headline).toBeVisible();
  });

  test("搜索浮层排序 + 结果页状态筛选进入 URL", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const search = page.getByTestId("prediction-search");
    await search.click();
    const overlay = page.getByTestId("prediction-search-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.getByText("Topics")).toBeVisible();

    await overlay.getByRole("button", { name: "Liquidity" }).click();
    await expect(page).toHaveURL(/\/prediction\?sort=liq$/);
    await expect(page.getByTestId("prediction-search-results")).toBeVisible();

    await page.getByTestId("prediction-search-status-resolved").click();
    await expect(page).toHaveURL(/\/prediction\?sort=liq&status=resolved$/);
    await expect(page.getByTestId("prediction-search-empty")).toBeVisible();

    await page.getByTestId("prediction-search-clear").click();
    await expect(page).not.toHaveURL(/sort=|status=/);
    await expect(page.getByTestId("prediction-headline")).toBeVisible();
  });

  test("搜索浮层打开后输入框保持焦点，输入不会关闭浮层", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const searchRequests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/prediction/v1/search") {
        searchRequests.push(url.searchParams.get("q") ?? "");
      }
    });

    const search = page.getByTestId("prediction-search");
    await search.click();
    const overlay = page.getByTestId("prediction-search-overlay");
    await expect(overlay).toBeVisible();
    await expect(search).toBeFocused();

    await search.click();
    await expect(search).toBeFocused();
    await expect(overlay).toBeVisible();

    await search.pressSequentially("btc");

    await expect(search).toHaveValue("btc");
    await expect(page.getByTestId("prediction-search-overlay")).toBeVisible();
    await expect(page.getByTestId("prediction-search-preview").first()).toBeVisible();
    expect(searchRequests).toEqual(["btc"]);
  });

  test("头条多结果：概率历史图 top-4 条线 + 图例装配出来（跨 Gamma/CLOB provider）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction");

    const headline = page.getByTestId("prediction-headline");
    await expect(headline).toBeVisible();

    // 图例把图上的线和左边候选行对应起来
    await expect(headline.getByText("Alice")).toHaveCount(2); // 候选行 + 图例
    // 多序列图叠进同一个 SVG（3 腿 ⇒ 3 条线，未及 4 的上限）
    await expect(headline.locator("svg.recharts-surface")).toBeVisible();
    await expect(headline.locator(".recharts-line-curve")).toHaveCount(3);
  });

  test("本地收藏刷新后保留（零身份）", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const star = page.getByTestId("prediction-card").first().getByTestId("prediction-favorite");

    await expect(star).toHaveAttribute("aria-pressed", "false");
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");

    // 刷新后仍收藏（localStorage 持久）
    await page.reload();
    const starAfter = page
      .getByTestId("prediction-card")
      .first()
      .getByTestId("prediction-favorite");
    await expect(starAfter).toHaveAttribute("aria-pressed", "true");
  });

  test("locale 切换 en → zh：URL 切换 + 网格重渲不白屏", async ({ page }) => {
    await page.goto("/en-US/prediction");
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);

    await switchLocaleInPlace(page, "zh-CN");

    await expect(page).toHaveURL(/\/zh-CN\/prediction/);
    // 重渲后横幅与网格仍在（catalog 懒加载 + 路由重渲不炸白屏）
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByTestId("prediction-headline")).toBeVisible();
  });
});

test.describe("prediction 头条 binary 形态", () => {
  // 只喂 binary event ⇒ 它就是头条（默认夹具的头条是 multi，这里补另一支）
  test.use({ predictionMock: { events: [BTC_EVENT] } });

  test("半环 + 一对只读价按钮 + 单序列面积图；网格空但页面不塌", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const headline = page.getByTestId("prediction-headline");
    await expect(headline).toBeVisible();
    await expect(headline).toContainText(BTC_TITLE);

    // 只读价按钮——**无 Buy 动词**（下单是 Phase-2，详情页今天也只读）
    // 「Yes」两处：价格按钮 + 图例（稿的 binary series 即名 Yes）；「No」只在价格按钮
    await expect(headline.getByText("Yes", { exact: true })).toHaveCount(2);
    await expect(headline.getByText("No", { exact: true })).toBeVisible();
    await expect(headline).not.toContainText("Buy");
    await expect(headline).toContainText("¢");

    // 单序列 = 面积图 + 一项图例（照稿）
    await expect(headline.locator(".recharts-area-area")).toHaveCount(1);

    // 唯一可渲染事件当了头条 ⇒ 网格空，但不渲「没有市场」空态、也不重复渲成两处
    await expect(page.getByTestId("prediction-card")).toHaveCount(0);
    await expect(page.getByText("1 market · trades settle in pUSD")).toBeVisible();
  });
});

test.describe("prediction 概率历史取数失败", () => {
  test.use({ predictionMock: { failPriceHistory: true } });

  test("图挂了 → 横幅照常渲染，首屏不塌（图与主体解耦）", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const headline = page.getByTestId("prediction-headline");
    await expect(headline).toBeVisible();
    await expect(headline).toContainText(ELECTION_TITLE);
    // 主体的事件信息 + 当前概率 + 只读价照出（它们不依赖历史图）
    // 注：概率不钉具体值——WS 实时价会覆盖 REST 快照（那是该有的行为，不是本条要测的）
    await expect(headline).toContainText("Alice");
    await expect(headline.locator("li").first()).toContainText("%");
    await expect(headline).toContainText("¢");
    // 图没了，但只是没了——不塌
    await expect(headline.locator("svg.recharts-surface")).toHaveCount(0);
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
  });
});

/**
 * 盘口面（Phase-2，票 01–04）。**只验装配旅程**——累计公式 / 档位序 / refcount / Last 换算等语义
 * 已在 domain 单测 + ACL 单测 + headless 集成测里锁死（ADR-0051：能低层抓的 bug 不上高层）。
 * 这里只问真浏览器才答得了的问题：展开能不能出档、切侧换不换、tab 崩不崩、locale 重渲漏不漏译。
 */

/** 只喂 binary（BTC）⇒ 它当头条、详情页恰一行 outcome，断言不必挑行。 */
const bookMock = { events: [BTC_EVENT] } as const;

/** 进 BTC 详情页并展开那一行 outcome。 */
async function openBook(page: Page): Promise<void> {
  await page.goto("/en-US/prediction/will-btc-hit-100k");
  await page.getByRole("button", { name: "Toggle details for Yes" }).click();
}

test.describe("prediction 盘口面", () => {
  test.use({ predictionMock: bookMock });

  test("展开 outcome 行 → Order Book tab 出真实档位（非白屏、非空态、非加载态）", async ({
    page,
  }) => {
    await openBook(page);

    // 默认停在 Order Book tab
    await expect(page.getByRole("tab", { name: "Order Book" })).toHaveAttribute(
      "data-state",
      "active",
    );

    // 档位 + 价差条真的渲出来了（非加载态 / 非空态 / 非错误态）。
    // 注：读数正确性（累计公式 / 档位序归一）归 domain 与 ACL 单测——这里只证「装配起来了、有数」。
    const book = page.getByTestId("order-book");
    await expect(book.getByText("62.1¢")).toBeVisible();
    await expect(page.getByTestId("book-spread")).toContainText("0.2¢");
    await expect(book.getByText("No open orders on this side yet.")).toBeHidden();
    await expect(book.getByText("Could not load the order book.")).toBeHidden();
  });

  test("切 TRADE YES ⇄ NO → 读数换成对侧那一本（各取各的 book，不镜像推导）", async ({ page }) => {
    await openBook(page);
    await expect(page.getByTestId("order-book").getByText("62.1¢")).toBeVisible();

    await page.getByRole("button", { name: /TRADE YES/ }).click();

    // 换成 No token 自己那本；Yes 侧的读数不得残留（切侧串台只有真浏览器能证）
    await expect(page.getByRole("button", { name: /TRADE NO/ })).toBeVisible();
    const book = page.getByTestId("order-book");
    await expect(book.getByText("38.1¢")).toBeVisible();
    await expect(book.getByText("62.1¢")).toBeHidden();
  });

  test("三 tab 可切；Graph / Resolution 占位不崩（空壳，不出假数据）", async ({ page }) => {
    await openBook(page);

    for (const name of ["Graph", "Resolution"] as const) {
      await page.getByRole("tab", { name }).click();
      await expect(page.getByRole("tab", { name })).toHaveAttribute("data-state", "active");
      // 占位空壳：不渲 ladder，也不许冒出「敬请期待」式的假承诺
      await expect(page.getByTestId("book-spread")).toBeHidden();
    }

    // 切回来盘口还在（tab 往返不掉数据）
    await page.getByRole("tab", { name: "Order Book" }).click();
    await expect(page.getByTestId("book-spread")).toBeVisible();
  });

  test("locale 切 en → zh：盘口重渲 + 标签走翻译（不漏译成英文）", async ({ page }) => {
    await openBook(page);
    // 断言限定在盘口容器内——「shares」在票据/结算文案里也有，全页 getByText 会撞上
    await expect(page.getByTestId("order-book").getByText("SHARES", { exact: true })).toBeVisible();

    await switchLocaleInPlace(page, "zh-CN");
    await expect(page).toHaveURL(/\/zh-CN\/prediction\//);

    // 切 locale 只换 route param、不卸载页面组件 ⇒ 展开态（壳内 useState）留着，盘口原地重渲。
    // 这正是要验的：**开着的盘口**换语言后列头走中文 catalog，不漏译成英文。
    const book = page.getByTestId("order-book");
    await expect(book.getByText("数量", { exact: true })).toBeVisible();
    await expect(book.getByText("累计额", { exact: true })).toBeVisible();
    await expect(book.getByText("SHARES", { exact: true })).toBeHidden();
  });
});

test.describe("prediction 盘口取数失败", () => {
  // `/book` 全线 500——走 mock 的 failBook override，不在 spec 里内联重写路由。
  test.use({ predictionMock: { ...bookMock, failBook: true } });

  test("取数失败 → 错误态 + 重试出路（不是无声空白）", async ({ page }) => {
    await openBook(page);

    const book = page.getByTestId("order-book");
    await expect(book.getByText("Could not load the order book.")).toBeVisible();
    await expect(book.getByRole("button", { name: "Retry" })).toBeVisible();
    // 错误 ≠ 空盘口：不得渲成「这一侧暂无挂单」（把「失败」误读成「没流动性」）
    await expect(book.getByText("No open orders on this side yet.")).toBeHidden();
  });
});

/**
 * 一级分类导航 —— category 迁 path（ADR-0073，票 04）。
 *
 * 跨 provider 装配只有真浏览器抓得到：URL **path 段** → 落地对应面 → 装配重渲。**ADR-0077/0078 后全部 11 个
 * tag 分类都已是 surface**（registry facet 面或 crypto/weather bespoke），不再有「通用网格」分类。本组用
 * geopolitics（root-universe registry surface）验 nav path 机制：chip 点选 → path 段 → surface 侧栏+网格装出来、
 * BTC（Trending 的 crypto 卡）不落 geopolitics 面 = 「切分类真的换了查询」的铁证。
 */
test.describe("prediction 一级分类导航（迁 path）", () => {
  test("导航条渲出 12 个分类 chip（11 tag 分类 + Trending），Trending 默认选中", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction");

    const nav = page.getByTestId("prediction-category-nav");
    await expect(nav).toBeVisible();
    // 11 个 tag 分类（含 ADR-0077 批量新增的 politics/finance/iran）+ Trending = 12 tab。
    await expect(nav.getByRole("tab")).toHaveCount(12);
    await expect(page.getByTestId("prediction-category-trending")).toHaveAttribute(
      "data-state",
      "active",
    );
  });

  test("点分类 chip → URL 进 path /prediction/<cat> + surface 装配 + 分类头文案", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction");
    await expect(page.getByTestId("prediction-headline")).toBeVisible();

    await page.getByTestId("prediction-category-geopolitics").click();

    // category 进 path（非 ?category=）——ADR-0073
    await expect(page).toHaveURL(/\/prediction\/geopolitics$/);
    // registry surface 态无头条横幅、走 FacetBrowseSurface：侧栏常驻带计数 + 网格出 geopolitics 卡。
    await expect(page.getByTestId("prediction-headline")).toHaveCount(0);
    await expect(page.getByTestId("geopolitics-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("geopolitics-facet-all")).toContainText("3");
    await expect(page.getByText(GEO_UKRAINE_TITLE)).toBeVisible();
    // 换了查询的铁证：Trending 的 BTC 卡不落 geopolitics 面
    await expect(page.getByText(BTC_TITLE)).toHaveCount(0);
    // 分类头文案（categoryCopy 的 sub）现在住网格正上方那一行，不再是页面 h1——h1 已固定成
    // `PredictionNav` 的「Prediction Markets」（A-15）。
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prediction Markets");
    await expect(page.getByTestId("browse-context-line")).toBeVisible();
  });

  test("深链 /prediction/geopolitics 直接落该 surface（可分享 / 刷新保留）", async ({ page }) => {
    await page.goto("/en-US/prediction/geopolitics");

    await expect(page.getByTestId("prediction-category-geopolitics")).toHaveAttribute(
      "data-state",
      "active",
    );
    await expect(page.getByTestId("geopolitics-facet-sidebar")).toBeVisible();
    await expect(page.getByText(GEO_UKRAINE_TITLE)).toBeVisible();
    await expect(page.getByText(BTC_TITLE)).toHaveCount(0);
  });

  test("点 Trending → 回 /prediction 默认（头条横幅复现、path 无 category 段）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/geopolitics");
    await expect(page.getByTestId("prediction-headline")).toHaveCount(0);

    await page.getByTestId("prediction-category-trending").click();

    await expect(page).toHaveURL(/\/prediction$/);
    await expect(page.getByTestId("prediction-headline")).toContainText(ELECTION_TITLE);
  });

  test.describe("空 surface（无夹具事件）", () => {
    // ADR-0078 后 esports 是 registry surface（不再是通用网格分类）——空 event 集 ⇒ FacetBrowseSurface
    // 自身空态（`esports-surface-empty` / `No markets match these filters`），非旧通用网格 `prediction-empty`。
    test.use({ predictionMock: { surfaces: { esports: [] } } });

    test("/prediction/esports 空 → surface 空态，导航条仍在（切得走）", async ({ page }) => {
      await page.goto("/en-US/prediction/esports");
      await expect(page.getByTestId("esports-surface-empty")).toBeVisible();
      await expect(page.getByTestId("prediction-category-nav")).toBeVisible();
    });
  });

  /**
   * 详情页也挂这一条（ADR-0065 A-14）——照稿顶替原「Back to markets」按钮。
   *
   * 🔴 第二条是本次改动的**安全闸**，不是锦上添花：返回按钮已被删掉，导航条是详情页
   * 唯一的出口。它要是没渲出来或点不动，详情页就是死路（且 not-found 态更是无路可走）。
   */
  test("详情页挂同一条导航条，且**一个 tab 都不高亮**（详情页不属于任何分类）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/markets/will-btc-hit-100k");

    const nav = page.getByTestId("prediction-category-nav");
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("tab")).toHaveCount(12);
    // 高亮 Trending 会撒谎（用户可能是从 Crypto 列表点进来的）⇒ 选中态必须是空集。
    await expect(nav.locator('[role=tab][data-state="active"]')).toHaveCount(0);
    // 稿删了返回按钮（三个 detail 稿 grep 零命中）——这里守住它不复活。
    await expect(page.getByText("Back to markets")).toHaveCount(0);
  });

  test("🔴 从详情页点分类 chip → 真的走得回列表（删了返回按钮后的唯一出口）", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/will-btc-hit-100k");
    await expect(page.getByTestId("probability-chart")).toBeVisible();

    await page.getByTestId("prediction-category-geopolitics").click();

    await expect(page).toHaveURL(/\/prediction\/geopolitics$/);
    await expect(page.getByText(GEO_UKRAINE_TITLE)).toBeVisible();
    // 落地后选中态回到正常（列表页照旧高亮自己那一格）——顺带证明「不高亮」只是详情页的态。
    await expect(page.getByTestId("prediction-category-geopolitics")).toHaveAttribute(
      "data-state",
      "active",
    );
  });

  /**
   * 🔴 上面两条都走**成功分支**（event 取到了）——把 `<CategoryNav>` 挪进 `detail ? … : …` 里，
   * 它俩照样全绿。而 A-14.3 要守的恰恰是相反那一半：**not-found 态才是删掉返回按钮后真正会变成
   * 死路的那一态**。所以这一条深链一个夹具里没有的 slug，专测「取回来了、就是没有」时还走得出去。
   */
  test("🔴 not-found 态导航条仍在且点得动（A-14.3：它在三态分支之外，否则空态是死路）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/markets/no-such-market-anywhere");

    // 「取回来了、就是没有」——不是加载中，也不是崩了。
    await expect(page.getByText("Market not found.")).toBeVisible();
    // 这一态里页面上唯一走得出去的控件。
    const nav = page.getByTestId("prediction-category-nav");
    await expect(nav).toBeVisible();

    await page.getByTestId("prediction-category-geopolitics").click();
    await expect(page).toHaveURL(/\/prediction\/geopolitics$/);
    await expect(page.getByText(GEO_UKRAINE_TITLE)).toBeVisible();
  });

  /**
   * 账户下拉的**装配旅程**（Addendum 19）：按钮 → 面板 → 菜单项 → 换路由。
   *
   * 只有真浏览器能抓这条：Radix 的 portal 面板 + `asChild` 套 typed `<Link>` + TanStack 路由跳转，
   * 三者拼在一起的失败模式（面板不挂载 / 菜单项点了不导航 / locale 段丢失）在组件测里都看不见。
   *
   * ⚠️ 余额那两行**不在本条断言范围内**：确定性层的登录态由构建期 `DEV_AUTO_AUTH` 注入、没有
   * per-test 的未登录缝 ⇒ 「未登录整块不渲」这条判据在浏览器里造不出反例，它的闸在
   * `PredictionAccountBalances.test.tsx`（ADR-0051 选层：能低层抓的 bug 不上高层）。
   */
  test("账户下拉：点开出两个去处，点 My Predictions 落到 mine 面", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const trigger = page.getByTestId("prediction-account-menu");
    await expect(trigger).toBeVisible();
    await trigger.click();

    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "My Predictions" })).toBeVisible();
    // 🔴 第二项是「按钮该不该升级成下拉」的一半理由——它消失了这个控件就退化回一颗链接按钮。
    await expect(menu.getByRole("menuitem", { name: "Settings" })).toBeVisible();

    await menu.getByRole("menuitem", { name: "My Predictions" }).click();
    await expect(page).toHaveURL(/\/en-US\/prediction\/mine$/);
  });

  /**
   * 🔴 本票（A-15）的**核心诉求就是这一条**，其余都是它的手段：导航条在任何 prediction 面上都落在
   * 同一个 y，点来点去不跳。
   *
   * 上一轮（A-14）只把分类条搬去详情页，列表页 `top:151` / 详情页 `top:74` —— 跳 77px，而当时
   * **没有任何测试会红**。所以这条闸不是锦上添花：没有它，下一个人往标题块里加一行、或给某个面单独
   * 调一下容器 `gap`，就又跳了（实现期就撞到过一次 2px 差，正是 `gap-[18px]` vs `gap-4`）。
   *
   * 覆盖面刻意包含 not-found —— 那一态没有任何页面内容撑着，最容易被漏掉。
   */
  test("🔴 导航条在全部 prediction 面上落在同一个 y（本票的核心诉求：点击不跳）", async ({
    page,
  }) => {
    // 逐个整页打开五个面，vite dev 下超出默认 30s。
    test.setTimeout(120_000);
    const ROUTES = [
      "/en-US/prediction",
      "/en-US/prediction/geopolitics",
      "/en-US/prediction/markets/will-btc-hit-100k",
      "/en-US/prediction/markets/no-such-market-anywhere",
      "/en-US/prediction/mine",
    ];

    const tops: Record<string, number> = {};
    for (const route of ROUTES) {
      await page.goto(route);
      const nav = page.getByTestId("prediction-category-nav");
      await expect(nav).toBeVisible({ timeout: 30_000 });
      /* 等统计副标落地再量：各面都取「有内容」那一版来比，口径才一致（空版 vs 有内容版的同高
         是另一条约束，见下一个 test——本条只管**面与面之间**）。 */
      await expect(page.getByTestId("prediction-nav-stats")).toContainText("traded");
      tops[route] = (await nav.boundingBox())!.y;
    }

    // 全等——**刻意不 `Math.round`、不给容差**：亚像素差也是跳，而 round 会把它藏起来。
    const distinct = new Set(Object.values(tops));
    expect(distinct.size, `导航条 y 坐标在各面之间不一致：${JSON.stringify(tops, null, 2)}`).toBe(
      1,
    );
  });

  /**
   * 🔴 上一条守的是**面与面之间**；这一条守的是**同一个面在数据落地前后**——两个不同的抖动源，
   * 上一条盖不住这个（它等 `traded` 出现后才量，比的全是「有内容」版）。
   *
   * 统计未到时副标渲空行、落地后渲文字。空版高度由 `min-h-[18px]` 定；有内容版若不钉 `leading`，
   * 会走 preflight 的 `line-height:1.5` = **18.75px** ⇒ 数据落地的瞬间整块下移 0.75px。
   * 实测撞到过（review 抓出来的，当时 e2e 的 `Math.round` 恰好看不见）。
   */
  test("🔴 统计副标高度恒为 18px（空版与有内容版同高，数据落地不抖）", async ({ page }) => {
    await page.goto("/en-US/prediction");
    const subtitle = page.getByTestId("prediction-nav-stats");
    await expect(subtitle).toContainText("traded");
    await expect(subtitle).toBeVisible();

    expect((await subtitle.boundingBox())!.height).toBe(18);
  });

  test("旧 ?category=crypto 深链 → 302 迁到 path /prediction/crypto（线上旧链接不 404）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction?category=crypto");

    // ADR-0073 迁移桥：旧 query 深链重定向到 path
    await expect(page).toHaveURL(/\/prediction\/crypto$/);
    await expect(page.getByTestId("crypto-surface")).toBeVisible();
  });

  test("未知 1 段 /prediction/<slug> → 302 到详情 /markets/<slug>（旧详情深链兜底）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/will-btc-hit-100k");

    // ADR-0073：非已知分类的 1 段 = 事件 slug → 重定向到静态段详情
    await expect(page).toHaveURL(/\/prediction\/markets\/will-btc-hit-100k$/);
  });
});

/**
 * crypto bespoke surface 装配旅程（旗舰，票 05-08）。
 *
 * 只有真浏览器能抓这条跨 provider 装配：自家 BFF split endpoints（`/api/prediction/v1/crypto/{events,counts}`）取数 → 客户端 mapGammaEvent
 * 复原 → projectPredictionCards 分派（updown/binary/multi）→ facet 侧栏 + 类型 pills + 网格全装出来。path
 * 路由（category/facet 段）+ query（type）两轴分治。低层单测抓不到跨 provider 整页装配。
 */
// 卡片标题 = 壳按 ticker+cadence 拼的简洁本地化串（票 17），非 gamma 冗长 title。
// 夹具事件 tags 含 bitcoin+5M ⇒ en 拼成 "BTC Up or Down 5m"。
const CRYPTO_UPDOWN_TITLE = "BTC Up or Down 5m";
const CRYPTO_HIT_TITLE = "Will Bitcoin hit $100k?";
const CRYPTO_ETH_TITLE = "Ethereum price range?";

test.describe("prediction crypto bespoke surface", () => {
  test("进 /prediction/crypto 不白屏：侧栏带真实计数 + 网格三卡型齐出", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto");

    // 侧栏常驻带计数（BFF facets：all=3、bitcoin=2、ethereum=1）
    const sidebar = page.getByTestId("crypto-facet-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(page.getByTestId("crypto-facet-all")).toContainText("3");
    await expect(page.getByTestId("crypto-facet-bitcoin")).toContainText("2");
    await expect(page.getByTestId("crypto-facet-ethereum")).toContainText("1");

    // 网格三卡型（updown / binary / multi）全装出来
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);
    await expect(page.getByText(CRYPTO_UPDOWN_TITLE)).toBeVisible();
    await expect(page.getByText(CRYPTO_HIT_TITLE)).toBeVisible();
    await expect(page.getByText(CRYPTO_ETH_TITLE)).toBeVisible();
  });

  test("点侧栏 facet → path /prediction/crypto/<slug> + 网格重取该 facet", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto");
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);

    await page.getByTestId("crypto-facet-bitcoin").click();

    await expect(page).toHaveURL(/\/prediction\/crypto\/bitcoin$/);
    // bitcoin 只有 updown + hit（2 张），ethereum 那张不在
    await expect(page.getByTestId("prediction-card")).toHaveCount(2);
    await expect(page.getByText(CRYPTO_ETH_TITLE)).toHaveCount(0);
  });

  test("类型 pill → ?type= + facet×type 交集 + 侧栏 count 联动", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto");

    await page.getByTestId("crypto-type-up-or-down").click();

    await expect(page).toHaveURL(/\?type=up-or-down/);
    // 交集 = 仅 updown 事件
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(CRYPTO_UPDOWN_TITLE)).toBeVisible();
    // 侧栏 count 随 type 联动收窄：all=1、bitcoin=1、ethereum=0
    await expect(page.getByTestId("crypto-facet-all")).toContainText("1");
    await expect(page.getByTestId("crypto-facet-ethereum")).toContainText("0");
  });

  test("正交：选 type 后点侧栏 facet **保留** type（两轴独立，不互相重置）", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto?type=up-or-down");

    // 点 bitcoin facet：path 加 facet 段，但 ?type= 保留（facet 与 type 正交，PRD D3）
    await page.getByTestId("crypto-facet-bitcoin").click();

    await expect(page).toHaveURL(/\/prediction\/crypto\/bitcoin\?type=up-or-down/);
    // 仍是 bitcoin × up-or-down 交集
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(CRYPTO_UPDOWN_TITLE)).toBeVisible();
  });

  test("深链 /prediction/crypto/bitcoin?type=up-or-down 直接正确落态", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto/bitcoin?type=up-or-down");

    // facet 段 + type 参同时生效 ⇒ 仅 BTC updown
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(CRYPTO_UPDOWN_TITLE)).toBeVisible();
    // pill + 侧栏选中态都对
    await expect(page.getByTestId("crypto-type-up-or-down")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("updown 卡：Up/Down 按钮 + %Up 半环 + 窗口倒计时 + LIVE 徐", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto/5M");

    const card = page.getByTestId("prediction-card").filter({ hasText: CRYPTO_UPDOWN_TITLE });
    await expect(card).toBeVisible();
    // Up/Down 大按钮（%Up=0.58 ⇒ Up 58¢ / Down 42¢）。用 testid 定位：ProbGauge 副标题（票 da5a5481
    // 照稿新增）也印 `Up` 文案 ⇒ 裸 getByText("Up") 撞两个匹配（strict mode violation）。
    await expect(card.getByTestId("updown-up-button")).toBeVisible();
    await expect(card.getByTestId("updown-down-button")).toBeVisible();
    await expect(card).toContainText("58%"); // %Up 半环
    await expect(card).toContainText("LIVE");
    // 倒计时走动（endDate 远期 ⇒ 恒有值；格式 H:MM:SS / MM:SS）
    await expect(card.getByText(/\d+:\d{2}(:\d{2})?/)).toBeVisible();
  });

  test("空 facet → No markets match 空态，侧栏常驻可切走", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto/dogecoin");

    await expect(page.getByTestId("crypto-surface-empty")).toBeVisible();
    // 侧栏常驻（能切回别的 facet）
    await expect(page.getByTestId("crypto-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("crypto-facet-all")).toBeVisible();
  });

  test("locale 切 en → zh：crypto surface 重渲不白屏", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto");
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);

    await switchLocaleInPlace(page, "zh-CN");

    await expect(page).toHaveURL(/\/zh-CN\/prediction\/crypto/);
    await expect(page.getByTestId("crypto-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);
  });
});

/**
 * weather bespoke surface 装配旅程（票 03/04，ADR-0075）。
 *
 * 只有真浏览器能抓这条跨 provider 装配：自家 BFF（`/api/prediction/v1/weather/events` full-set）取数 →
 * 客户端 mapGammaEvent 复原 → projectPredictionCards 分派（binary/multi）→ facet 侧栏（含 Temperature
 * 两层树）+ 网格全装出来。path 路由（category/facet 段）单轴。低层单测抓不到跨 provider 整页装配。
 */
const WX_TOKYO_HIGH = "Highest temperature in Tokyo today?";
const WX_LONDON_LOW = "Lowest temperature in London today?";
const WX_PANDEMIC = "New pandemic declared in 2026?";
const WX_GLOBAL = "Hottest year on record in 2026?";

test.describe("prediction weather bespoke surface", () => {
  test("进 /prediction/weather 不白屏：侧栏带真实计数 + 网格出温度 multi + binary 卡", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/weather");

    // 侧栏常驻带计数（BFF facets：all=6、temperature=3、high=2、low=1、precipitation=1、global=1、pandemics=1）
    const sidebar = page.getByTestId("weather-facet-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(page.getByTestId("weather-facet-all")).toContainText("6");
    await expect(page.getByTestId("weather-facet-temperature")).toContainText("3");
    await expect(page.getByTestId("weather-facet-pandemics")).toContainText("1");

    // 网格 6 卡：温度 multi + 降水/疫情/气候 binary 都装出来
    await expect(page.getByTestId("prediction-card")).toHaveCount(6);
    await expect(page.getByText(WX_TOKYO_HIGH)).toBeVisible();
    await expect(page.getByText(WX_PANDEMIC)).toBeVisible();
    await expect(page.getByText(WX_GLOBAL)).toBeVisible();
  });

  test("Temperature 两层树：父 + High/Low 子档常驻，父计数 = 子和", async ({ page }) => {
    await page.goto("/en-US/prediction/weather");

    // 父 + 两子档都在侧栏（一层树，ADR-0075 D4）
    await expect(page.getByTestId("weather-facet-temperature")).toBeVisible();
    await expect(page.getByTestId("weather-facet-high-temperature")).toContainText("2");
    await expect(page.getByTestId("weather-facet-low-temperature")).toContainText("1");
  });

  test("点子分类 → path /prediction/weather/<slug> + 网格按 facet 重取", async ({ page }) => {
    await page.goto("/en-US/prediction/weather");
    await expect(page.getByTestId("prediction-card")).toHaveCount(6);

    await page.getByTestId("weather-facet-pandemics").click();

    await expect(page).toHaveURL(/\/prediction\/weather\/pandemics$/);
    // pandemics 只有 1 张，温度那些不在
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(WX_PANDEMIC)).toBeVisible();
    await expect(page.getByText(WX_TOKYO_HIGH)).toHaveCount(0);
  });

  /**
   * 🔴 票 15 的两个交付物各配一条机器闸，且**只有真浏览器抓得到**：
   * ① 侧栏计数在切档时逐字不变——改前 facet 进 queryKey ⇒ `data` 变 `undefined` ⇒ 11 个数字集体闪成 `—`；
   * ② 切档零请求——全量并集已在手，本地投影即可，这是「切档 1.0~3.5s → 0ms」的判据本身。
   * 两条都是**改前必红**的断言，不是回归护栏。
   */
  test("切档：侧栏计数逐字不变（不闪 `—`）+ 零 BFF 请求", async ({ page }) => {
    await page.goto("/en-US/prediction/weather");
    await expect(page.getByTestId("prediction-card")).toHaveCount(6);

    const sidebar = page.getByTestId("weather-facet-sidebar");
    // `toHaveText` 按 `textContent` 比对（不是 `innerText`）——flex 行内 label/count 两个 span 会被
    // `innerText` 拆成各自一行，`textContent` 则原样拼接；两者混用在这必然假红，捕获须用同一套 API。
    const countsBefore = (await sidebar.textContent()) ?? "";

    const bffHits: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/prediction/v1/weather")) bffHits.push(req.url());
    });

    await page.getByTestId("weather-facet-pandemics").click();
    await expect(page).toHaveURL(/\/prediction\/weather\/pandemics$/);
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);

    await expect(sidebar).toHaveText(countsBefore);
    expect(bffHits).toEqual([]);
  });

  test("选 High/Low 子档过滤生效（两层树可下钻）", async ({ page }) => {
    await page.goto("/en-US/prediction/weather");

    await page.getByTestId("weather-facet-low-temperature").click();

    await expect(page).toHaveURL(/\/prediction\/weather\/low-temperature$/);
    // low = 只 London（1 张）；Tokyo high 不在
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(WX_LONDON_LOW)).toBeVisible();
    await expect(page.getByText(WX_TOKYO_HIGH)).toHaveCount(0);
  });

  test("侧栏计数与网格条数自洽（选 temperature → count 3 = 网格 3）", async ({ page }) => {
    await page.goto("/en-US/prediction/weather/temperature");

    await expect(page.getByTestId("weather-facet-temperature")).toContainText("3");
    // 温度并集 = high(2) + low(1) = 3，网格实际 3 张（内部自洽，非逐字节对官网）
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);
    await expect(page.getByText(WX_PANDEMIC)).toHaveCount(0);
  });

  test("深链 /prediction/weather/global 直达余项桶（可分享 / 刷新保留）", async ({ page }) => {
    await page.goto("/en-US/prediction/weather/global");

    // global 余项 = 只 climate 那张（1）；温度不在
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(WX_GLOBAL)).toBeVisible();
    await expect(page.getByText(WX_TOKYO_HIGH)).toHaveCount(0);
  });

  test("非法 facet /prediction/weather/nonsense → 落 All（侧栏常驻可切走，不白屏）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/weather/nonsense");

    // 非法 facet 落 All ⇒ 全 6 张 + 侧栏常驻
    await expect(page.getByTestId("weather-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(6);
  });

  test("locale 切 en → zh：weather surface 重渲不白屏", async ({ page }) => {
    await page.goto("/en-US/prediction/weather");
    await expect(page.getByTestId("prediction-card")).toHaveCount(6);

    await switchLocaleInPlace(page, "zh-CN");

    await expect(page).toHaveURL(/\/zh-CN\/prediction\/weather/);
    await expect(page.getByTestId("weather-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(6);
  });
});

/**
 * tech bespoke surface 装配旅程（票 02/03，ADR-0076）。
 *
 * 只有真浏览器能抓这条跨 provider 装配：自家 BFF（`/api/prediction/v1/tech`，12-tag 并集聚合）取数 →
 * 客户端 mapGammaEvent 复原 → projectPredictionCards 分派（binary/multi）→ facet 侧栏（扁平 12 档、
 * **无余项桶**）+ 网格全装出来。path 路由（category/facet 段）单轴。**桶重叠非 partition**（Σ子档 > All）
 * 是 tech 与 weather 的差异，本组专验。低层单测抓不到跨 provider 整页装配。
 */
const TECH_GPT6 = "GPT-6 released by end of year?";
const TECH_OPENAI_VAL = "OpenAI valuation hits $1T by December?";
const TECH_SCIENCE = "Net-positive fusion energy demonstrated in 2026?";
const TECH_TIKTOK = "TikTok banned in the US in 2026?";

test.describe("prediction tech bespoke surface", () => {
  test("进 /prediction/tech 不白屏：12 档侧栏带真实计数 + 网格 binary 卡齐出", async ({ page }) => {
    await page.goto("/en-US/prediction/tech");

    // 侧栏常驻带计数（BFF facets：all=4、ai=2、openai=2、big-tech=1、science=1、tiktok=1）
    const sidebar = page.getByTestId("tech-facet-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(page.getByTestId("tech-facet-all")).toContainText("4");
    await expect(page.getByTestId("tech-facet-ai")).toContainText("2");
    await expect(page.getByTestId("tech-facet-science")).toContainText("1");

    // 网格 4 卡（去重并集，非 Σ子档）
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);
    await expect(page.getByText(TECH_GPT6)).toBeVisible();
    await expect(page.getByText(TECH_SCIENCE)).toBeVisible();
  });

  test("侧栏无 Global 余项桶（tech 首个无余项实例，D2）", async ({ page }) => {
    await page.goto("/en-US/prediction/tech");

    // 12 档全在、但没有 weather 那种 global 余项档
    await expect(page.getByTestId("tech-facet-ai")).toBeVisible();
    await expect(page.getByTestId("tech-facet-prediction-markets")).toBeVisible();
    await expect(page.getByTestId("tech-facet-global")).toHaveCount(0);
  });

  test("桶重叠非 partition：Σ子档 > All（gpt6 落 ai+big-tech+openai 三桶）", async ({ page }) => {
    await page.goto("/en-US/prediction/tech");

    // gpt6 同时挂 ai/big-tech/openai ⇒ 三桶都计它一次：ai=2 openai=2 big-tech=1，Σ > all=4。
    await expect(page.getByTestId("tech-facet-ai")).toContainText("2");
    await expect(page.getByTestId("tech-facet-openai")).toContainText("2");
    await expect(page.getByTestId("tech-facet-big-tech")).toContainText("1");
    await expect(page.getByTestId("tech-facet-all")).toContainText("4");
  });

  test("点子分类 → path /prediction/tech/<slug> + 网格按 facet 重取 + 计数自洽", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/tech");
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);

    await page.getByTestId("tech-facet-ai").click();

    await expect(page).toHaveURL(/\/prediction\/tech\/ai$/);
    // ai 桶 = gpt6 + openai-val（2 张，= 侧栏 ai 计数，内部自洽）；science/tiktok 不在
    await expect(page.getByTestId("prediction-card")).toHaveCount(2);
    await expect(page.getByText(TECH_GPT6)).toBeVisible();
    await expect(page.getByText(TECH_OPENAI_VAL)).toBeVisible();
    await expect(page.getByText(TECH_SCIENCE)).toHaveCount(0);
  });

  test("长尾 tiktok=1：侧栏计数 === 网格 1 张（内部自洽，D1）", async ({ page }) => {
    await page.goto("/en-US/prediction/tech/tiktok");

    await expect(page.getByTestId("tech-facet-tiktok")).toContainText("1");
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(TECH_TIKTOK)).toBeVisible();
    await expect(page.getByText(TECH_GPT6)).toHaveCount(0);
  });

  test("非法 facet /prediction/tech/nonsense → 落 All（侧栏常驻可切走，不白屏）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/tech/nonsense");

    // 非法 facet 落 All ⇒ 全 4 张 + 侧栏常驻
    await expect(page.getByTestId("tech-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);
  });

  test("locale 切 en → zh：tech surface 重渲不白屏", async ({ page }) => {
    await page.goto("/en-US/prediction/tech");
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);

    await switchLocaleInPlace(page, "zh-CN");

    await expect(page).toHaveURL(/\/zh-CN\/prediction\/tech/);
    await expect(page.getByTestId("tech-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);
  });
});

/**
 * culture bespoke surface 装配旅程（票 01/02/03；tech 孪生 ADR-0076）。
 *
 * 只有真浏览器能抓这条跨 provider 装配：自家 BFF（`/api/prediction/v1/culture`，14-tag 并集聚合）取数 →
 * 客户端 mapGammaEvent 复原 → projectPredictionCards 分派（binary/multi）→ facet 侧栏（扁平 14 档、
 * **无余项桶**）+ 网格全装出来。path 路由（category/facet 段）单轴。**桶重叠非 partition**（Σ子档 > All）
 * + **label≠slug（Tweet Markets）** 是 culture 专属，本组专验。低层单测抓不到跨 provider 整页装配。
 */
const CU_TRIAL = "Celebrity defendant convicted in 2026?";
const CU_POPSTAR = "Pop star wins Album of the Year?";
const CU_ART = "Banksy artwork sells for over $10M in 2026?";
const CU_EUROVISION = "Sweden wins Eurovision 2026?";

test.describe("prediction culture bespoke surface", () => {
  test("进 /prediction/culture 不白屏：14 档侧栏带真实计数 + 网格 binary 卡齐出", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/culture");

    // 侧栏常驻带计数（BFF facets：all=4、celebrities=2、courts=1、music=1、awards=1、art=1、eurovision=1）
    const sidebar = page.getByTestId("culture-facet-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(page.getByTestId("culture-facet-all")).toContainText("4");
    await expect(page.getByTestId("culture-facet-celebrities")).toContainText("2");
    await expect(page.getByTestId("culture-facet-art")).toContainText("1");

    // 网格 4 卡（去重并集，非 Σ子档）
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);
    await expect(page.getByText(CU_TRIAL)).toBeVisible();
    await expect(page.getByText(CU_ART)).toBeVisible();
  });

  test("侧栏无 Global 余项桶（culture 无余项实例，D2）+ label≠slug（Tweet Markets 档在场）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/culture");

    // 14 档全在、但没有 weather 那种 global 余项档
    await expect(page.getByTestId("culture-facet-music")).toBeVisible();
    await expect(page.getByTestId("culture-facet-eurovision")).toBeVisible();
    await expect(page.getByTestId("culture-facet-global")).toHaveCount(0);
    // label≠slug：档 testid 用 slug `tweets-markets`，展示 label 是 "Tweet Markets"。
    await expect(page.getByTestId("culture-facet-tweets-markets")).toContainText("Tweet Markets");
  });

  test("桶重叠非 partition：Σ子档 > All（popstar 落 celebrities+music+awards 三桶）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/culture");

    // popstar 挂 celebrities/music/awards，trial 挂 celebrities/courts ⇒ celebrities=2，Σ > all=4。
    await expect(page.getByTestId("culture-facet-celebrities")).toContainText("2");
    await expect(page.getByTestId("culture-facet-music")).toContainText("1");
    await expect(page.getByTestId("culture-facet-awards")).toContainText("1");
    await expect(page.getByTestId("culture-facet-courts")).toContainText("1");
    await expect(page.getByTestId("culture-facet-all")).toContainText("4");
  });

  test("点子分类 → path /prediction/culture/<slug> + 网格按 facet 重取 + 计数自洽", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/culture");
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);

    await page.getByTestId("culture-facet-celebrities").click();

    await expect(page).toHaveURL(/\/prediction\/culture\/celebrities$/);
    // celebrities 桶 = trial + popstar（2 张，= 侧栏 celebrities 计数，内部自洽）；art/eurovision 不在
    await expect(page.getByTestId("prediction-card")).toHaveCount(2);
    await expect(page.getByText(CU_TRIAL)).toBeVisible();
    await expect(page.getByText(CU_POPSTAR)).toBeVisible();
    await expect(page.getByText(CU_ART)).toHaveCount(0);
  });

  test("长尾 eurovision=1：侧栏计数 === 网格 1 张（内部自洽，D1）", async ({ page }) => {
    await page.goto("/en-US/prediction/culture/eurovision");

    await expect(page.getByTestId("culture-facet-eurovision")).toContainText("1");
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(CU_EUROVISION)).toBeVisible();
    await expect(page.getByText(CU_TRIAL)).toHaveCount(0);
  });

  test("非法 facet /prediction/culture/nonsense → 落 All（侧栏常驻可切走，不白屏）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/culture/nonsense");

    // 非法 facet 落 All ⇒ 全 4 张 + 侧栏常驻
    await expect(page.getByTestId("culture-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);
  });

  test("locale 切 en → zh：culture surface 重渲不白屏", async ({ page }) => {
    await page.goto("/en-US/prediction/culture");
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);

    await switchLocaleInPlace(page, "zh-CN");

    await expect(page).toHaveURL(/\/zh-CN\/prediction\/culture/);
    await expect(page.getByTestId("culture-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(4);
  });
});

/**
 * 批量 category facet 面装配旅程（ADR-0077：注册表统一横向机器 + root-universe / union 两形态）。
 *
 * 只有真浏览器能抓这条跨 provider 装配：自家 BFF（`/api/prediction/v1/<key>`）取数 → 客户端 mapGammaEvent 复原 →
 * projectPredictionCards 分派 → 通用 `<FacetBrowseSurface>` 侧栏 + 网格全装出来。**root-universe（politics）**
 * 专验「父孤儿只落 All、无 Other 桶、别名档 label≠slug」；**union（iran）** 专验「借自他类的 oil 档、别名档」。
 */
const POL_USEL = "Presidential Election Winner 2028?";
const POL_MIDTERMS = "Democrats win the 2026 Midterms?";
const POL_ORPHAN = "Wildcard political shock in 2026?";

test.describe("prediction root-universe surface (politics)", () => {
  test("进 /prediction/politics 不白屏：侧栏带真实计数 + 网格 binary 卡齐出", async ({ page }) => {
    await page.goto("/en-US/prediction/politics");

    // 侧栏常驻带计数（BFF facets：all=3〔含孤儿〕、us-presidential-election=1、trump=1、midterms=1）。
    await expect(page.getByTestId("politics-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("politics-facet-all")).toContainText("3");
    await expect(page.getByTestId("politics-facet-midterms")).toContainText("1");

    // 网格 3 卡（去重工作集，含孤儿）。
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);
    await expect(page.getByText(POL_USEL)).toBeVisible();
    await expect(page.getByText(POL_ORPHAN)).toBeVisible();
  });

  test("别名档 label≠slug（US Election）+ 无 Other/global 余项桶（root-universe，D3）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/politics");

    // 档 testid 用 slug `us-presidential-election`，展示 label 是 "US Election"（走共享 copy 字典）。
    await expect(page.getByTestId("politics-facet-us-presidential-election")).toContainText(
      "US Election",
    );
    // root-universe 无余项桶：不冒 global/other 档（父孤儿只落 All）。
    await expect(page.getByTestId("politics-facet-global")).toHaveCount(0);
    await expect(page.getByTestId("politics-facet-other")).toHaveCount(0);
  });

  test("点子分类 → path /prediction/politics/<slug> + 网格按 facet 重取；孤儿不落任何子档", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/politics");
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);

    await page.getByTestId("politics-facet-midterms").click();

    await expect(page).toHaveURL(/\/prediction\/politics\/midterms$/);
    // midterms 桶 = 1 张（= 侧栏计数，内部自洽）；孤儿 pol-orphan 不在任何子档下。
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(POL_MIDTERMS)).toBeVisible();
    await expect(page.getByText(POL_ORPHAN)).toHaveCount(0);
  });

  test("非法 facet /prediction/politics/nonsense → 落 All（侧栏常驻、不白屏）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/politics/nonsense");

    await expect(page.getByTestId("politics-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-card")).toHaveCount(3);
  });
});

const IRAN_CEASEFIRE = "Iran ceasefire holds through 2026?";
const IRAN_OIL = "Oil above $100 in 2026?";

test.describe("prediction union surface (iran)", () => {
  test("进 /prediction/iran 不白屏：union 侧栏带计数 + 借自 geopolitics 的 oil 档在场", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/iran");

    // union：all=2（并集去重），别名档 + 借来的 oil 档。
    await expect(page.getByTestId("iran-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("iran-facet-all")).toContainText("2");
    // 别名档 label≠slug：slug `diplomacy-ceasefire`，展示 "Iran Ceasefire"。
    await expect(page.getByTestId("iran-facet-diplomacy-ceasefire")).toContainText(
      "Iran Ceasefire",
    );
    // 借自 geopolitics 的 oil 档（union 策展拉进 iran），计数 1。
    await expect(page.getByTestId("iran-facet-oil")).toContainText("1");

    await expect(page.getByTestId("prediction-card")).toHaveCount(2);
    await expect(page.getByText(IRAN_CEASEFIRE)).toBeVisible();
  });

  test("点借来的 oil 档 → /prediction/iran/oil + 网格按 facet 重取（内部自洽）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/iran");
    await expect(page.getByTestId("prediction-card")).toHaveCount(2);

    await page.getByTestId("iran-facet-oil").click();

    await expect(page).toHaveURL(/\/prediction\/iran\/oil$/);
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    await expect(page.getByText(IRAN_OIL)).toBeVisible();
    await expect(page.getByText(IRAN_CEASEFIRE)).toHaveCount(0);
  });
});

test.describe("prediction nav — 批量新增入口（politics/finance/iran）", () => {
  test("顶栏出现 Politics / Finance / Iran chip，点 Politics → 落 root-universe 面", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction");

    // ADR-0077 批量新增的三个 nav 入口在场。
    await expect(page.getByTestId("prediction-category-politics")).toBeVisible();
    await expect(page.getByTestId("prediction-category-finance")).toBeVisible();
    await expect(page.getByTestId("prediction-category-iran")).toBeVisible();

    await page.getByTestId("prediction-category-politics").click();

    await expect(page).toHaveURL(/\/prediction\/politics$/);
    await expect(page.getByTestId("politics-facet-sidebar")).toBeVisible();
  });
});

/**
 * crypto 面的 live 收敛（票 10/11）——**僵尸窗口不许上网格** + 活窗口显 LIVE 徽。
 *
 * 🔴 本块的断言在 mock registry 化时被订正过一次，值得记档：旧版喂一个「已结束窗口」进 crypto 面，
 * 断言它**渲染出来但不显 LIVE**。那个状态**在生产上到不了**——BFF 先 `end_date_min=now` 硬过滤、再跑
 * `selectLiveMarkets` 剔 `endDate <= now`，已结束窗口根本不会进网格（旧 mock 自持迷你投影、绕过了
 * `selectLiveMarkets`，那句「e2e mock 绕过真实 select」原本就写在这段注释里）。于是它测的是一条不存在的
 * 路径，而真正该盯的「僵尸漏进网格」（`5M 显 165 vs 官网 7` 的那个真 bug）反而没人守。
 *
 * 现在 mock 跑真 `selectLiveMarkets`，断言随之改成生产语义：**活窗口在、僵尸不在**。
 * 而「LIVE 徽与倒计时同源」那条不变式仍有覆盖，且在更该在的层——`useCountdown.test.ts`
 * （其文件头即写明「= UpDownCard 的 LIVE 徽判据源」），`isLive = countdown !== null` 是单表达式派生、
 * 无第二个源可漂移（ADR-0051：能被低层抓到的 bug 绝不上 e2e）。
 */
test.describe("prediction crypto surface — live 收敛", () => {
  const updownBase = CRYPTO_SURFACE_EVENTS[0]!; // 索引 0 = updown 卡
  // 标题由 ticker+cadence 拼（票 17）→ 两卡用不同 coin 以标题可区分：BTC(未来) vs ETH(已结束)。
  const upDownTags = (coin: string) => [
    { slug: "crypto" },
    { slug: "up-or-down" },
    { slug: coin },
    { slug: "5M" },
  ];
  test.use({
    predictionMock: {
      surfaces: {
        crypto: [
          {
            ...updownBase,
            id: "live-win",
            slug: "live-win",
            tags: upDownTags("bitcoin"),
            endDate: "2099-01-01T00:00:00Z",
          },
          {
            ...updownBase,
            id: "ended-win",
            slug: "ended-win",
            tags: upDownTags("ethereum"),
            endDate: "2020-01-01T00:00:00Z",
          },
        ],
      },
    },
  });

  test("活窗口带 LIVE 徽 + 倒计时上网格；僵尸窗口被 BFF 剔尽（不靠前端兜）", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto");

    const liveCard = page.getByTestId("prediction-card").filter({ hasText: "BTC Up or Down 5m" });
    await expect(liveCard).toBeVisible();
    await expect(liveCard).toContainText("LIVE");
    await expect(liveCard.getByText(/\d+:\d{2}(:\d{2})?/)).toBeVisible();

    // 僵尸窗口（endDate 已过）**整张卡都不该在**——这是 `5M 显 165 vs 官网 7` 的回归靶。
    // 断言「卡不存在」而非「卡在但没 LIVE 徽」：后者是旧 mock 绕过 selectLiveMarkets 才有的幻象。
    // 先等活卡渲染（上面）再断言缺席，避免缺席型断言赶在首屏之前通过。
    await expect(
      page.getByTestId("prediction-card").filter({ hasText: "ETH Up or Down 5m" }),
    ).toHaveCount(0);
  });
});

/**
 * updown 详情页（票 14/15）——点 5M(updown) 卡进详情，曾因 `Up/Down ≠ Yes/No` → kind unsupported →
 * `projectEventDetail` 返 null → "Market not found"（findings/04）。验专属 `projectUpDownDetail` + `UpDownDetailBody`
 * 装出 Up/Down 票据 + 图 defer 占位，不再空态。详情按 slug 走 gamma `/events?slug=`（mock 从 events 集喂）。
 */
test.describe("prediction updown 详情页", () => {
  // 把 updown 事件塞进 trending events 集 → detail 的 slug 查询能命中。
  test.use({ predictionMock: { events: [CRYPTO_SURFACE_EVENTS[0]!] } });

  test("点 updown 事件 → 详情不再 Market not found：Up/Down 票据 + 标的价格图", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/markets/btc-up-or-down-today");

    // 不再空态
    await expect(page.getByText("Market not found.")).toHaveCount(0);
    // 标题 = 简洁本地化 h1（票 17）
    await expect(page.getByRole("heading", { name: "BTC Up or Down 5m" })).toBeVisible();
    // Up/Down 票据两侧（reuse PredictionTicket；Down 侧区别于 binary 的 No，价随行情故只配 \d+¢）
    await expect(page.getByText(/Up \d+¢/)).toBeVisible();
    await expect(page.getByText(/Down \d+¢/)).toBeVisible();
    // 标的价格曲线已落地（票 04）——原来的「Price chart coming soon」占位随之退休。
    // 曲线本身的断言归 `updown-chart.spec.ts`；这里只确认这一页装配出了图，不是占位。
    await expect(page.getByTestId("underlying-price-chart")).toBeVisible();
    await expect(page.getByText("Price chart coming soon")).toHaveCount(0);
  });

  /**
   * 盘口卡（本轮票 04/06）。**只验装配旅程**——累计公式 / 档位序归一 / 种子的时刻守卫 / 终结态迁移
   * 已在 domain 单测 + ACL 单测 + headless 集成测里锁死（ADR-0051：能低层抓的 bug 不上高层）。
   * 这里只问真浏览器才答得了的：常驻展开出不出档、切侧换不换那本账、切侧联不联动票据。
   */
  test("盘口卡常驻展开出真实档位 + `Last` 冷启动即有值（不显 `—` 干等 WS）", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-up-or-down-today");

    const book = page.getByTestId("order-book");
    // 默认展开（判照稿：官网默认折叠，我们判定盘口是这一页的核心决策信息）——无需先点任何东西。
    await expect(book).toBeVisible();
    // Up 侧那一本的读数（tick 0.001 ⇒ 一位小数）。
    await expect(book.getByText("71.2¢")).toBeVisible();
    // 冷启动 `Last` 由 `/trades` 播种（0.709 → 70.9¢）——没有它这条分隔条整个 5m 窗口都会是 `—`。
    await expect(page.getByTestId("book-spread")).toContainText("70.9¢");
    await expect(book.getByText("Could not load the order book.")).toBeHidden();
  });

  test("切 `Trade Down` → 读数换成 Down 那一本，**同时**把右栏票据切到 Down", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-up-or-down-today");

    const book = page.getByTestId("order-book");
    await expect(book.getByText("71.2¢")).toBeVisible();

    await page.getByRole("button", { name: "Trade Down" }).click();

    // 各取各的 book：Down 侧读数出现、Up 侧读数不得残留（切侧串台只有真浏览器能证）。
    await expect(book.getByText("29.2¢")).toBeVisible();
    await expect(book.getByText("71.2¢")).toBeHidden();
    // 🔴 联动：盘口与票据共享**同一个**页面级选中侧状态（官网实测如此），不是各说各话。
    // 选票据那个按钮（文案 `Down 29¢`），别撞上盘口的 `Trade Down` tab。
    await expect(page.getByRole("button", { name: /^Down \d+¢$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("button", { name: /^Up \d+¢$/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

/**
 * 盘口**已终结**（`/book` 404）——修的是既有线上 bug：所有已结算市场此前都显示
 * 「取数失败」+ 一个**永远点不成功的 Retry**。
 *
 * 🔴 **binary 才是这条文案的归宿**：它的 ladder 住在 outcome 行展开后的 tab 里，用户得主动点开
 * 才看得见 ⇒ 留一句终结说明是对的（抽掉整个 tab 只会让面板剩两个占位空壳）。updown 那张常驻展开
 * 的整卡走另一条规则——见下一个 describe。
 */
test.describe("prediction 盘口已终结（binary：tab 里留终结文案）", () => {
  test.use({ predictionMock: { ...bookMock, settledBook: true } });

  test("404 → 明确终结文案，且**不出 Retry**（区别于取数失败）", async ({ page }) => {
    await openBook(page);

    const book = page.getByTestId("order-book");
    await expect(book.getByText("Trading has ended for this market.")).toBeVisible();
    // 终结 ≠ 失败：重试一万次也还是 404 ⇒ 不给一个点不动的按钮。
    await expect(book.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(book.getByText("Could not load the order book.")).toBeHidden();
    // 终结 ≠ 空盘口：别把「已收盘」误读成「冷清」。
    await expect(book.getByText("No open orders on this side yet.")).toBeHidden();
  });
});

/**
 * updown 盘口终结 ⇒ **整张卡不渲染**（官网 2026-08-02 实测：已裁决窗的「订单簿」区整块从 DOM 消失，
 * 只有 live / 待裁决窗才留着）。
 *
 * 判据是**服务端的 `/book` 404**，不是客户端倒计时、也不是 Gamma `closed`——本域两次前科都栽在
 * 后两者上（窗口刚过时 book 常仍 200 且堆着清算墙，那段是真信息，不该被倒计时抹掉）。
 *
 * 这条与上面 binary 那条是**同一决策的两面**，一起读才完整。
 */
test.describe("updown 盘口终结 ⇒ 整卡不出", () => {
  test.use({
    predictionMock: {
      events: [SETTLED_UPDOWN_EVENT],
      cryptoWindowPhase: "settled",
      settledBook: true,
    },
  });

  test("已结算窗：盘口卡整块不渲染，成交量改由规则卡承接", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-up-or-down-settled");

    // 先证页面真装起来了——否则下面那些 `toHaveCount(0)` 只是「整页没渲染」的假绿。
    await expect(page.getByTestId("market-closed-card")).toBeVisible();

    // 卡壳、切侧 tab、ladder 一个都不留（不是「留个空壳写句话」）。
    await expect(page.getByTestId("order-book")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Trade Down" })).toHaveCount(0);
    await expect(page.getByText("Trading has ended for this market.")).toHaveCount(0);

    // 🔴 Vol 原本只印在盘口卡头上 ⇒ 卡一撤它就没了。规则卡这一格是它的固定落点，
    // 三个阶段都在，不随盘口存亡漂移。
    const rules = page.getByTestId("rules-card");
    await expect(rules).toContainText("Volume");
    await expect(rules).toContainText("$30.0M");
  });
});

/**
 * 已裁决 binary 盘：侧栏出结束卡而非下单票据（Addendum 11）。
 *
 * 🔴 这条盯的是 updown 之外那一半——updown 有 `CryptoWindow` 兜着，binary/multi 的唯一判据是
 * market 级 `closed` + `outcomePrices` 的 1/0。两条路各有各的闸，漏一条就是漏一半的页面。
 */
test.describe("prediction 已裁决盘", () => {
  test.use({ predictionMock: { events: [RESOLVED_BINARY_EVENT] } });

  test("结束卡替下单票据，赢家取价恰为 1 的那侧", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-hit-100k-resolved");

    await expect(page.getByTestId("market-closed-card")).toBeVisible();
    await expect(page.getByTestId("market-closed-outcome")).toContainText("Outcome: Yes");

    // 票据整体不在（不是「在但禁用」——那仍会让用户填一遍数字才发现下不了）。
    await expect(page.getByTestId("prediction-ticket-submit")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Buy /i })).toHaveCount(0);

    // 列表里那条腿也标成已结算，不再摆两个必被拒的买入按钮。
    await expect(page.getByTestId("outcome-row-settled")).toContainText("Yes");
  });
});

test.describe("prediction crypto surface 取数失败", () => {
  test.use({ predictionMock: { failSurfaces: ["crypto"] } });

  test("BFF 502 → 错误态（不是无声空白），侧栏仍在", async ({ page }) => {
    await page.goto("/en-US/prediction/crypto");

    await expect(page.getByText("Couldn’t load crypto markets. Please try again.")).toBeVisible();
    await expect(page.getByTestId("crypto-facet-sidebar")).toBeVisible();
  });
});

/**
 * 搜索收编 URL search param（票 03）。**ADR-0077/0078 后自由文本搜索是 Trending 独有**：所有 tag 分类都成了
 * surface（registry facet 面或 crypto/weather bespoke），一律走结构化 facet 侧栏、刻意藏页级搜索框
 * （`PredictionPage` canSearch = !isBespokeSurface）。故「分类内自由文本搜索」不再存在——下面既验 Trending 搜索
 * 收 `?q=`，也守住「进 surface 分类无页级搜索框」这条边界（曾有 `geopolitics?q=` 叠加测，随分类 surface 化作废）。
 */
test.describe("prediction 搜索态进 URL", () => {
  test("输入搜索 → URL 带 ?q= + 结果过滤 + 刷新保留", async ({ page }) => {
    await page.goto("/en-US/prediction");

    await page.getByTestId("prediction-search").fill("BTC");

    await expect(page).toHaveURL(/\?q=BTC/);
    await expect(
      page.getByTestId("prediction-search-result").filter({ hasText: BTC_TITLE }),
    ).toBeVisible();
    await expect(page.getByText(ELECTION_TITLE)).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("prediction-search")).toHaveValue("BTC");
    await expect(page.getByText(BTC_TITLE)).toBeVisible();
  });

  /**
   * 曾断言「surface 分类**没有**页级搜索框」（`canSearch = !isBespokeSurface`）。A-15 把搜索框收进
   * 三面共享的 `PredictionNav` ⇒ 它现在**恒渲**，且落在 `/prediction?q=`（不是原地过滤 surface）。
   * 这正是 PRD story 8 那句「空分类里搜索无用但无害；搜索框消失是死路」要的形态。
   */
  test("surface 分类上搜索框仍在，且搜索会带着词回到 Trending 面（A-15）", async ({ page }) => {
    await page.goto("/en-US/prediction/geopolitics");

    // 确认落在 registry surface（侧栏常驻）——不是加载/错误态误判。
    await expect(page.getByTestId("geopolitics-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("prediction-search")).toBeVisible();

    await page.getByTestId("prediction-search").fill("BTC");

    // 离开 surface 回到能搜的那个面，词跟着走。
    await expect(page).toHaveURL(/\/prediction\?q=BTC$/);
    await expect(page.getByText(BTC_TITLE)).toBeVisible();
  });

  test("清空搜索 → URL 去掉 ?q=，回默认视图", async ({ page }) => {
    await page.goto("/en-US/prediction?q=BTC");
    await expect(page.getByText(ELECTION_TITLE)).toHaveCount(0);

    await page.getByTestId("prediction-search-clear-input").click();

    await expect(page).not.toHaveURL(/q=/);
    await expect(page.getByTestId("prediction-headline")).toContainText(ELECTION_TITLE);
  });
});

/**
 * sports/esports 降维 facet 面装配旅程（票 05，ADR-0078；行式卡 PRD #54 A1 之后）。
 *
 * 只有真浏览器能抓这条跨 provider 装配：自家 BFF（`/api/prediction/v1/{esports,sports}`，降维 union + Live
 * 谓词档）取数 → 客户端 mapGammaEvent 复原 → projectPredictionCards 分派出 **game 卡**（moneyline 两队，
 * 非 Yes/No，若投影不认会静默丢卡）→ Live 侧栏档（isLiveGame 谓词非 tag）+ 联赛/游戏 tag 档全装出来。
 *
 * 🔴 这两个面的 game 事件现在渲的是**行式卡**（`game-row-card`），不是 186 定高方卡
 * （`prediction-card`）——判据是**容器不是 kind**：混合网格里的 game 事件仍渲方卡（见 Trending 那两条
 * 布局闸）。故本区块的选择器一律是行的那个 testid。
 */
test.describe("prediction esports 降维面", () => {
  test("进 /prediction/esports：Live 谓词档 + 游戏档带计数 + 行式赛事卡（两队 moneyline）渲染", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/esports");

    // 侧栏常驻带计数（BFF facets：all=3、live=1、counter-strike-2=1、league-of-legends=1、dota-2=1）
    await expect(page.getByTestId("esports-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("esports-facet-all")).toContainText("3");
    // Live 谓词档：僵尸（endDate 已过）被剔 ⇒ 只 1（CS2），非 3（挂 live=true 的有 2）
    await expect(page.getByTestId("esports-facet-live")).toContainText("1");
    await expect(page.getByTestId("esports-facet-counter-strike-2")).toContainText("1");

    // 行式卡：两队名 + moneyline 价（非 Yes/No；若 projectPredictionCard 不认 game 会空页）。
    // 🔴 三张全是行、**一张方卡都没有**——这条就是「面真的分叉了」的闸。
    await expect(page.getByTestId("game-row-card")).toHaveCount(3);
    await expect(page.getByTestId("prediction-card")).toHaveCount(0);
    const cs2 = page.getByTestId("game-row-card").filter({ hasText: "NAVI" });
    await expect(cs2.getByText("FaZe", { exact: true }).first()).toBeVisible();
    // 行上的价是美分口径（官网行式面同此）；行不印事件标题（两队行本身就是标题面）
    await expect(cs2.getByText("62¢")).toBeVisible();
    await expect(cs2.getByText("CS2: NAVI vs FaZe")).toHaveCount(0);

    // 分组头：All 档按联赛分组（`resolveGameRowGroupBy`），组头印件数走 ICU plural
    await expect(page.getByTestId("game-row-section")).toHaveCount(3);
    await expect(page.getByTestId("game-row-section").filter({ hasText: "CS2" })).toContainText(
      "1 game",
    );

    // 队标 / 比分 / 赛程进度（票 03）——**这条链只有这一层量得到全程**：线格式裁剪 → mapGammaEvent
    // 复原 → 白名单解析 → 渲染。组件测从视图模型起步、wire 测停在 DTO，中间那几段断了都没红灯。
    // 进行中：`score="000-000|1-0|Bo3"` 解中段 ⇒ 1 / 0；`period="2/3"` ⇒ GAME 2。
    await expect(cs2.getByTestId("team-score")).toHaveText(["1", "0"]);
    await expect(cs2.getByText("GAME 2")).toBeVisible();
    await expect(cs2.locator("img")).toHaveCount(2);
    // 战绩：电竞夹具两队都是全零占位 `0-0` ⇒ **整行一格都不印**（视同没有，判据在 domain）
    await expect(cs2.getByTestId("team-record")).toHaveCount(0);
    // 队色（票 04）——**同理只有这一层量得到**：组件测停在 CSS 变量的值上，量不到 Tailwind 有没有真为
    // `bg-[var(--team-surface)]` / `dark:text-[var(--team-text-dark)]` 生成规则（漏生成时变量照样在
    // style 里、遮罩却是透明的 / 字色还是继承来的中性色）。
    await expect(cs2.getByTestId("team-accent-surface").first()).toHaveCSS(
      "background-color",
      "rgb(16, 112, 64)",
    );
    // 字色是**钳过明度**的那一份：产品默认暗色主题 ⇒ `#107040`（OKLCH L=0.4812）被抬到下限 0.68。
    // 这条同时是 `dark:` 分支唯一的端到端闸——组件测在 jsdom 里没有 CSS，跑不到主题分支。
    await expect(cs2.getByRole("link", { name: "Moneyline NAVI, 62¢" })).toHaveCSS(
      "color",
      "oklch(0.68 0.1135 154.82)",
    );
    // 未开赛的那张（LoL）夹具照样带着比分串 ⇒ 比分列整列不渲、meta 行回开赛时间。
    const lol = page.getByTestId("game-row-card").filter({ hasText: "Gen.G" });
    await expect(lol.getByTestId("team-score")).toHaveCount(0);
    await expect(lol.getByText("GAME")).toHaveCount(0);
  });

  test("点 Live 档 → path /prediction/esports/live + 只剩正在进行的比赛（谓词过滤非 tag）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/esports");
    await expect(page.getByTestId("game-row-card")).toHaveCount(3);

    await page.getByTestId("esports-facet-live").click();

    await expect(page).toHaveURL(/\/prediction\/esports\/live$/);
    // 仅 live 的 CS2（僵尸 Dota + 未开赛 LoL 不在）
    await expect(page.getByTestId("game-row-card")).toHaveCount(1);
    await expect(page.getByText("NAVI", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("T1", { exact: true })).toHaveCount(0);
  });

  test("点游戏档 → path /prediction/esports/<slug> + 重取该游戏（且分组维度换成日期）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/esports");

    await page.getByTestId("esports-facet-counter-strike-2").click();

    await expect(page).toHaveURL(/\/prediction\/esports\/counter-strike-2$/);
    await expect(page.getByTestId("game-row-card")).toHaveCount(1);
    await expect(page.getByText("NAVI", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("T1", { exact: true })).toHaveCount(0);
    // 档已锁定项目 ⇒ 组头改印**日期**（不再印项目名，那一维在这一档恒 1 组、零信息）。
    // 只钉形状不钉具体日期：夹具的开赛时刻按本机时区落到哪一天随 CI 时区变。
    await expect(page.getByTestId("game-row-section")).toHaveCount(1);
    await expect(page.getByTestId("game-row-section")).toContainText(/^\w{3}, \w{3} \d/);
  });

  test.describe("无正在进行的比赛（僵尸/未开赛剔尽）", () => {
    // 只留非-live 事件（LoL 未开赛 live=false）⇒ Live 谓词档计数 0、/esports/live 网格空态。
    test.use({
      predictionMock: {
        surfaces: { esports: ESPORTS_SURFACE_EVENTS.filter((e) => e["live"] !== true) },
      },
    });

    test("/prediction/esports/live 无 live 比赛 → Live 档显 0 + surface 空态兜底", async ({
      page,
    }) => {
      await page.goto("/en-US/prediction/esports/live");
      // 侧栏 Live 档常驻显 0（诚实、可切走），网格走 surface 空态
      await expect(page.getByTestId("esports-facet-live")).toContainText("0");
      await expect(page.getByTestId("esports-surface-empty")).toBeVisible();
    });
  });
});

test.describe("prediction sports 降维面", () => {
  test("进 /prediction/sports：Live 档 + 联赛档 + 行式赛事卡 与 futures 方卡共存", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/sports");

    // 侧栏（BFF facets：all=3、live=1、mlb=1、tennis=1、world-cup=1）
    await expect(page.getByTestId("sports-facet-sidebar")).toBeVisible();
    await expect(page.getByTestId("sports-facet-all")).toContainText("3");
    await expect(page.getByTestId("sports-facet-live")).toContainText("1");
    await expect(page.getByTestId("sports-facet-mlb")).toContainText("1");

    // 🔴 两区并存：game 事件（MLB / 网球）进**行式区**、非-game 的 World Cup futures 仍是方卡。
    // 分流判据是投影后的 kind ⇒ futures 不会因为面换了形态就消失（那会让赛季外的联赛档变空页）。
    await expect(page.getByTestId("game-row-card")).toHaveCount(2);
    await expect(page.getByTestId("prediction-card")).toHaveCount(1);
    const mlb = page.getByTestId("game-row-card").filter({ hasText: "White Sox" });
    await expect(mlb.getByText("Blue Jays", { exact: true }).first()).toBeVisible();
    const wc = page.getByTestId("prediction-card").filter({ hasText: "World Cup Winner" });
    await expect(wc.getByText("Argentina", { exact: true })).toBeVisible();

    // 非-电竞的两种实测形态（票 03）：mlb 的 `score="3-2"` 命中单段式、`period="Top 1st"` 不是 `n/m`
    // ⇒ 有比分列、无 `GAME n`；网球的逗号分列比分不在白名单 ⇒ 不印，展示名走 `alias`（`C. Alcaraz`
    // 非全名，队行 + 赔率格各一次）。两者都不许因为解不出就把行或那一格搞没。
    await expect(mlb.getByTestId("team-score")).toHaveText(["3", "2"]);
    await expect(mlb.getByText("GAME")).toHaveCount(0);
    // 战绩：夹具里 White Sox 有真战绩、Blue Jays 是全零占位 ⇒ **只印一格**（线格式 → ACL → 投影
    // → 渲染这条链只有这一层量得到全程）
    await expect(mlb.getByTestId("team-record")).toHaveText(["61-53"]);
    const tennis = page.getByTestId("game-row-card").filter({ hasText: "Sinner" });
    await expect(tennis.getByText("C. Alcaraz", { exact: true })).toHaveCount(2);
    await expect(tennis.getByTestId("team-score")).toHaveCount(0);

    // 🔴 三档赔率格（票 03）——**这条链只有这一层量得到全程**：线格式的 `line`/`competitive` 条件下发
    // → ACL 复原 → domain 选主线 → 按项目的档映射 → 六格渲染。夹具的 SPREAD / TOTAL 各挂两条候选，
    // 且**数组首条不是主线** ⇒ 印出 `-1.5` / `8.5` 就证明主线选取真的跑了（印 `-2.5` / `10.5` = 取了数组序）。
    // 价是 **WS 实时价**（票 07：三档全接）——夹具的四本账刻意与 REST 快照（44/56/47/53）不同，
    // 且同档两侧不互补 ⇒ 「还在印快照」「一侧取补数」「四格订到同一条 token」三种错接线都判得出。
    await expect(mlb.getByRole("link", { name: "Spread White Sox -1.5, 41¢" })).toBeVisible();
    await expect(mlb.getByRole("link", { name: "Spread Blue Jays +1.5, 63¢" })).toBeVisible();
    await expect(mlb.getByRole("link", { name: "Total Over 8.5, 36¢" })).toBeVisible();
    await expect(mlb.getByRole("link", { name: "Total Under 8.5, 58¢" })).toBeVisible();
    // 一行 7 个链接（左块 + 六格）+ 1 个按钮（收藏星），**六格全指向本行 event 的详情页**
    // （⛔ 永不跳兄弟 event——那边是 `Market not found.`）
    await expect(mlb.getByRole("link")).toHaveCount(7);
    await expect(mlb.getByRole("button")).toHaveCount(1);
    const hrefs = await mlb
      .getByRole("link")
      .evaluateAll((els) => els.map((el) => el.getAttribute("href")));
    expect(new Set(hrefs)).toEqual(new Set(["/en-US/prediction/markets/mlb-sox-vs-jays"]));

    // 缺档的那一行（网球夹具只有 moneyline）：两列各印 `—`、**那四格不是链接**（链接只剩 3 个），
    // 且该组只有它一行 ⇒ 组头的 SPREAD / TOTAL 两列**置灰但仍在**（列宽不动）。
    await expect(tennis.getByRole("link")).toHaveCount(3);
    await expect(tennis.getByText("—")).toHaveCount(4);
    const tennisSection = page.getByTestId("game-row-section").filter({ hasText: "Sinner" });
    await expect(tennisSection.getByTestId("game-odds-header-spread")).toHaveAttribute(
      "data-dimmed",
      "true",
    );
    await expect(tennisSection.getByTestId("game-odds-header-moneyline")).toHaveAttribute(
      "data-dimmed",
      "false",
    );
    // MLB 那组三档齐全 ⇒ 一列都不灰（同一条判据的另一支，防「恒灰」假绿）
    const mlbSection = page.getByTestId("game-row-section").filter({ hasText: "White Sox" });
    await expect(mlbSection.getByTestId("game-odds-header-total")).toHaveAttribute(
      "data-dimmed",
      "false",
    );

    // 🔴 **列宽恒定**（PRD D4）：满档那行与缺档那行的同一列**逐像素等宽**——jsdom 量不了布局，
    // 这条只能在这一层。⚠️ 三列的宽度**同一次 evaluate 内量完**（分两次会落在不同帧上，是既有假红源）。
    const widths = await page.evaluate(() =>
      ["moneyline", "spread", "total"].map((key) =>
        [...document.querySelectorAll<HTMLElement>(`[data-testid="odds-column-${key}"]`)].map(
          (el) => el.getBoundingClientRect().width,
        ),
      ),
    );
    // 顺带钉住量到的行数：选择器漂了会静默变成「零列全过」
    expect(widths.map((w) => w.length)).toEqual([2, 2, 2]);
    for (const [first, second] of widths) expect(second).toBeCloseTo(first!, 1);
  });

  // 「点赔率格真的落到本行 event 的详情页」那条在 `prediction-sports-row.spec.ts`（本批新增的 e2e
  // 另起一条文件；这里只更新既有旅程自己长出来的断言）。

  test("点联赛档 mlb → path /prediction/sports/mlb + 只剩该联赛（World Cup futures 不在）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/sports");

    await page.getByTestId("sports-facet-mlb").click();

    await expect(page).toHaveURL(/\/prediction\/sports\/mlb$/);
    await expect(page.getByTestId("game-row-card")).toHaveCount(1);
    await expect(page.getByText("White Sox", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("World Cup Winner")).toHaveCount(0);
  });
});

/**
 * 🔴 **186 定高方卡的两道布局闸**（PRD #54 A2：判据是容器不是 kind）。sports/esports 换成行式卡之后，
 * 「game 事件渲方卡」只在**其余面的混合网格**上成立 ⇒ 这两条只能挂在 Trending（夹具经 `events` 注入
 * 一条 game 事件，`volume24hr` 最低 ⇒ 头条与既有网格断言的次序不动）。
 *
 * ⚠️ 三条取证纪律：① 先等图落地（图异步撑高）；② 高度在**同一次 evaluate 内**量完——分两次量会落在
 * 不同帧上，是既有教训里的假红源；③ 顺带断言量到的张数，否则选择器漂了会静默变成「零张全过」。
 */
test.describe("Trending 混合网格里的 game 方卡（两份渲染器共存）", () => {
  test.use({ predictionMock: { events: [...DEFAULT_TRENDING_EVENTS, TRENDING_GAME_EVENT] } });

  /**
   * 旧结构（缩略图标题头 + 两队行）实测 `scrollHeight 194 > clientHeight 186`，网格里**每一张** game 卡
   * 都把成交量那行画到卡外。
   *
   * ⚠️ **这道闸只对「压不扁的东西」有效**：flex 会先把可压缩的子块压扁再溢出，而压扁不动 `scrollHeight`
   * ⇒ 卡里三块都写死 `shrink-0`（见 `GameCard`），本闸才盯得住。
   */
  test("混合网格里的 game 方卡内容都落在卡内（scrollHeight <= clientHeight）", async ({ page }) => {
    await page.goto("/en-US/prediction");
    await expect(page.getByTestId("prediction-card")).toHaveCount(2);
    // 行式卡在这一页不该出现——game 事件在混合网格里仍渲方卡
    await expect(page.getByTestId("game-row-card")).toHaveCount(0);
    await page.waitForFunction(() => [...document.images].every((img) => img.complete));

    const measured = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-card-kind="game"]')].map((card) => ({
        slug: card.querySelector("a")?.getAttribute("href") ?? "?",
        scrollHeight: card.scrollHeight,
        clientHeight: card.clientHeight,
      })),
    );

    expect(measured).toHaveLength(1);
    expect(measured.filter((m) => m.scrollHeight > m.clientHeight)).toEqual([]);
  });

  /** 「四 kind 同高」是网格行对齐的既有不变量（PRD D2：卡高常量 186 不动）：这一页 = binary + game。 */
  test("game 方卡与 binary 卡等高（混合网格的行对齐不被赛事卡打乱）", async ({ page }) => {
    await page.goto("/en-US/prediction");
    await expect(page.getByTestId("prediction-card")).toHaveCount(2);
    await page.waitForFunction(() => [...document.images].every((img) => img.complete));

    const heights = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="prediction-card"]')].map(
        (card) => card.clientHeight,
      ),
    );

    expect(heights).toHaveLength(2);
    expect(new Set(heights).size).toBe(1);
  });
});
