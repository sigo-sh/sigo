import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/prediction";
import {
  SOCCER_MORE_MARKETS_EVENT,
  SOCCER_PARENT_EVENT,
  SOCCER_THREE_WAY_EVENT,
  SPORTS_SURFACE_EVENTS,
} from "../mocks/predictionMock";

/**
 * 行式赛事卡的**行为闸**（PRD #54 · 三档赔率格那一批）。
 *
 * 另起一条文件而不是往 `prediction-journey.spec.ts` 里堆：那条已 1592 行，且它守的是「装配旅程不
 * 白屏」；本文件守的是行式卡自己的行为。**既有测试的断言更新仍留在原地**（那是同一条旅程长出新
 * 内容，不是新旅程），只有新增的用例落这里。
 *
 * 🔴 后续票的 e2e（窄屏逐档丢列 / 行骨架不跳 / 错误态留旧内容 / 暗色队色底）也进本文件。
 */
test.describe("行式赛事卡 · 三档赔率格", () => {
  /**
   * 详情页走的是**另一条取数**（gamma `/events?slug=`，不经 BFF）⇒ 同一批赛事夹具要**再从 `events`
   * 那道口喂一次**；只喂 `surfaces` 的话详情页查不到这个 slug，落地就是 `Market not found.`——那是
   * 夹具的边界，不是产品的。
   */
  test.use({ predictionMock: { events: SPORTS_SURFACE_EVENTS } });

  /**
   * 🔴 **赔率格点了真的落到本行 event 的详情页**（PRD D8 / 用户故事 5）——组件测只量得到 `href`，
   * 量不到那个地址是不是真渲得出这场比赛（「卡片能点、点进去 `Market not found.`」在本仓复发过五次，
   * 而三档的数据来源是兄弟 market，正是最容易把链接指到兄弟 event 上的地方）。
   */
  test("点一个赔率格 → 落到本行 event 的详情页（不是兄弟 event 的 Market not found）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/sports");

    const mlb = page.getByTestId("game-row-card").filter({ hasText: "White Sox" });
    // 36¢ = 该 token 的 **WS 实时价**（票 07 起三档全接；REST 快照那份是 47¢）
    await mlb.getByRole("link", { name: "Total Over 8.5, 36¢" }).click();

    await expect(page).toHaveURL(/\/prediction\/markets\/mlb-sox-vs-jays$/);
    await expect(page.getByText("White Sox vs Blue Jays").first()).toBeVisible();
    await expect(page.getByText("Market not found.")).toHaveCount(0);
  });
});

/**
 * 两区分流（票 08）：上行式赛事区 + 下 `Futures & props` 方卡区。
 *
 * 🔴 **只有真浏览器量得到「行式区恒在上」**——组件测拿不到几何，DOM 次序也可以被 CSS `order` 推翻。
 * 分流判据本身（投影后 `card.kind`）是纯函数，但「分对了容器」这一步得看渲出来的两块。
 */
test.describe("行式赛事面 · 两区分流", () => {
  test("两区并存：game 走行、futures/props 走带标题的方卡区，且行式区恒在上", async ({ page }) => {
    await page.goto("/en-US/prediction/sports");

    // 默认 sports 夹具 = 2 场 game（MLB / 网球）+ 1 条 World Cup futures（multi 腿、无 games tag）
    await expect(page.getByTestId("game-row-card")).toHaveCount(2);

    const futures = page.getByTestId("futures-props-section");
    await expect(futures.getByText("Futures & props")).toBeVisible();
    await expect(futures.getByTestId("prediction-card")).toHaveCount(1);
    await expect(futures.getByText("World Cup Winner")).toBeVisible();
    // 反向：那条 futures 没有漏进行式区（分流判反了两边都还在页上，只有位置能揭穿）
    await expect(page.getByTestId("game-row-card").filter({ hasText: "World Cup" })).toHaveCount(0);

    // ⚠️ 量的是最后一组的**底边**（`y + height`）不是 `y`：只比 `y` 的话，方卡区套进最后一组里
    // （甚至与它重叠）也照样过——那正是这条闸要挡的形态。
    const lastRows = (await page.getByTestId("game-row-section").last().boundingBox())!;
    const futuresTop = (await futures.boundingBox())!.y;
    expect(futuresTop).toBeGreaterThanOrEqual(lastRows.y + lastRows.height);
  });

  test("方卡区 0 卡 ⇒ 整块不渲（含区标题）", async ({ page }) => {
    // esports 默认夹具全是 game 事件 ⇒ 下区没有任何卡
    await page.goto("/en-US/prediction/esports");

    await expect(page.getByTestId("game-row-card").first()).toBeVisible();
    await expect(page.getByTestId("futures-props-section")).toHaveCount(0);
    await expect(page.getByText("Futures & props")).toHaveCount(0);
  });

  test.describe("行式区 0 行", () => {
    test.use({
      predictionMock: {
        surfaces: { sports: SPORTS_SURFACE_EVENTS.filter((e) => e["id"] === "spo-wc-futures") },
      },
    });

    test("⇒ 整块不渲，但方卡区照出（⛔ 不落空态）", async ({ page }) => {
      await page.goto("/en-US/prediction/sports");

      await expect(page.getByTestId("futures-props-section")).toBeVisible();
      await expect(page.getByTestId("game-row-section")).toHaveCount(0);
      await expect(page.getByTestId("game-row-card")).toHaveCount(0);
      await expect(page.getByTestId("sports-surface-empty")).toHaveCount(0);
    });
  });
});

/**
 * 窄屏**逐档丢最右列**（票 10 · PRD D2）：board ≥620 三档 / ≥470 两档 / 其余只剩 MONEYLINE，
 * 战绩与 SPREAD 同档掉。
 *
 * 🔴 **闸只能在这一层**：判据是 CSS 容器查询，jsdom 不实现 `@container` ⇒ 同样的断言写进组件测是
 * **恒绿假闸**（三列永远都"在"）。断言点取两道阈值的**两侧各 ±1px**：阈值写反、`@max` 写成 `@min`、
 * 两条 `@max-*` 变体的层叠次序反了，都当场红。
 */
test.describe("行式赛事面 · 窄屏逐档退化", () => {
  /**
   * 桌面起步值沿用 `px-[22px]` 44 + `gap-3.5` 14 + sidebar 208；若起步落到 `<768px`，compact
   * rail 会让主栏改为 `vw − 44`。这里只拿常量猜首轮 viewport，随后量实际 board 再补差。
   */
  const BOARD_CHROME = 266;

  async function setBoardWidth(page: Page, board: number): Promise<void> {
    const boardWidth = async (): Promise<number> =>
      (await page.getByTestId("sports-board").boundingBox())!.width;
    let viewport = board + BOARD_CHROME;
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.setViewportSize({ width: viewport, height: 900 });
      const width = await boardWidth();
      if (width === board) return;
      viewport += Math.round(board - width);
    }
    expect(await boardWidth()).toBe(board);
  }

  test("board 620/619：619 丢 TOTAL，组头表头一起丢（SPREAD 仍在）", async ({ page }) => {
    await page.goto("/en-US/prediction/sports");

    const row = page.getByTestId("game-row-card").first();
    const header = page.getByTestId("game-row-section").first();

    await setBoardWidth(page, 620);
    await expect(row.getByTestId("odds-column-total")).toBeVisible();
    await expect(header.getByTestId("game-odds-header-total")).toBeVisible();

    await setBoardWidth(page, 619);
    await expect(row.getByTestId("odds-column-total")).toBeHidden();
    await expect(header.getByTestId("game-odds-header-total")).toBeHidden();
    // 丢的是**最右一列**：另外两列与它们的表头一个都不许跟着走
    await expect(row.getByTestId("odds-column-spread")).toBeVisible();
    await expect(row.getByTestId("odds-column-moneyline")).toBeVisible();
    await expect(header.getByTestId("game-odds-header-spread")).toBeVisible();
    await expect(header.getByTestId("game-odds-header-moneyline")).toBeVisible();
  });

  test("board 470/469：469 再丢 SPREAD，战绩同档掉（队名 / MONEYLINE 恒在）", async ({ page }) => {
    await page.goto("/en-US/prediction/sports");

    // 战绩只有 MLB 那行有（另一队是 `0-0` ⇒ domain 视同无、整格不印）
    const mlb = page.getByTestId("game-row-card").filter({ hasText: "White Sox" });
    const header = page.getByTestId("game-row-section").first();

    await setBoardWidth(page, 470);
    await expect(mlb.getByTestId("odds-column-spread")).toBeVisible();
    await expect(header.getByTestId("game-odds-header-spread")).toBeVisible();
    await expect(mlb.getByTestId("team-record")).toBeVisible();

    await setBoardWidth(page, 469);
    await expect(mlb.getByTestId("odds-column-spread")).toBeHidden();
    await expect(header.getByTestId("game-odds-header-spread")).toBeHidden();
    await expect(mlb.getByTestId("team-record")).toBeHidden();
    // 一档：MONEYLINE 与队名恒在（窄屏保的就是这两样）
    await expect(mlb.getByTestId("odds-column-moneyline")).toBeVisible();
    await expect(header.getByTestId("game-odds-header-moneyline")).toBeVisible();
    // 队名行那一份（`White Sox` 在一行里出现三次：队名 / ML 格 / 让分格）
    await expect(mlb.getByText("White Sox", { exact: true }).first()).toBeVisible();
  });

  test("窄屏两区维持分区（⛔ 不回落成方卡）+ 不引入新横滚", async ({ page }) => {
    await page.goto("/en-US/prediction/sports");
    await setBoardWidth(page, 469);

    // 行仍是行、方卡区仍是方卡区——真回落两区就同形了（G17 D4）
    await expect(page.getByTestId("game-row-card")).toHaveCount(2);
    await expect(page.getByTestId("futures-props-section")).toBeVisible();
    await expect(
      page.getByTestId("futures-props-section").getByTestId("prediction-card"),
    ).toHaveCount(1);

    // 一档下的行**不许自己撑出横滚**（board 320 是 G17 D5 的底线，再窄是存量残骸）
    await setBoardWidth(page, 320);
    const overflow = await page
      .getByTestId("game-row-card")
      .first()
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

/**
 * 加载态行骨架 + 错误态（票 11）。
 *
 * 🔴 **两条都只有真浏览器量得到**：「骨架 → 真行不跳」是几何（jsdom 不做布局）；「刷新失败不抹已渲
 * 内容」要的是**第二发**请求失败，而组件测拿不到 React Query 的轮询时钟。
 */
test.describe("行式赛事面 · 加载骨架", () => {
  test.use({ predictionMock: { slowSurfaces: ["sports"] } });

  test("首发出 6 条行骨架（只画行式区），落地后第一行落在原处、行高逐字相同", async ({ page }) => {
    await page.goto("/en-US/prediction/sports");

    const skeletonRows = page.getByTestId("game-row-skeleton-row");
    await expect(skeletonRows).toHaveCount(6);
    // 骨架期整栏没有任何真行 / 真方卡——testid 一旦复用，这两条会静默变成「已经有内容了」
    await expect(page.getByTestId("game-row-card")).toHaveCount(0);
    await expect(page.getByTestId("futures-props-section")).toHaveCount(0);
    // ⚠️ 「三档表头印真字 / 组头不造假名」那条在**组件测**里（`GameRowSkeleton.test.tsx`）——
    // 低层抓得住的不上高层（ADR-0051）。这里只量几何。
    const skeletonBox = (await skeletonRows.first().boundingBox())!;

    const firstRow = page.getByTestId("game-row-card").first();
    await expect(firstRow).toBeVisible();
    await expect(page.getByTestId("game-row-skeleton")).toHaveCount(0);
    const rowBox = (await firstRow.boundingBox())!;

    // 行高**逐字相同**是结构保证（外壳几何常量共用，见 `gameRowShell`）⇒ 这条不许留容差
    expect(rowBox.height).toBe(skeletonBox.height);
    // 第一行落在原处。⚠️ 留 1px 容差：骨架组头那条灰条与真组头的标题共用字号 ⇒ 行盒同高，但组头是
    // 文字度量撑起来的，字体渲染的亚像素差不该让这条闸变成 flaky。
    // ⚠️ 量的是**两向盘**这一档（sports 默认夹具）——三向盘 / 0 条 game 行 / 组头缺标题三档都会跳，
    // 是 `GameRowSkeleton` 文档里写明的已知取舍，⛔ 不承诺逐像素
    expect(Math.abs(rowBox.y - skeletonBox.y)).toBeLessThanOrEqual(1);
  });
});

test.describe("行式赛事面 · 错误态", () => {
  const ERROR_COPY = "Couldn’t load markets. Please try again.";

  test.describe("完全没有数据", () => {
    test.use({ predictionMock: { failSurfaces: ["sports"] } });

    test("⇒ 出既有那句文案（骨架收掉）", async ({ page }) => {
      await page.goto("/en-US/prediction/sports");

      await expect(page.getByText(ERROR_COPY)).toBeVisible();
      await expect(page.getByTestId("game-row-skeleton")).toHaveCount(0);
    });
  });

  test.describe("有数据但刷新失败", () => {
    test.use({ predictionMock: { failSurfaceRefreshes: ["sports"] } });

    /**
     * 🔴 `useTagFacetSurface` 设 `refetchInterval = staleTime`（本面 60s）⇒ 面上恒有背景轮询，而
     * RQ v5 背景刷新失败**保留 `data` 却把 `status` 置 `error`**——裸 `isError` 会把用户正在看的整栏
     * 换成一行文案。既有那条 `failSurfaces` 用例量的是**首发**错误态，抓不到这个形态。
     *
     * ⚠️ 60s 只能靠**假时钟**推（真等一分钟会把用例拖垮）：`runFor` 分两段——第一段推到轮询触发，
     * 第二段让 `retry: 1` 的退避重试也打完（退避定时器要等第一发响应回来才排上，一段推不完）。
     */
    test("⇒ 静默留旧内容等下一轮自愈（⛔ 不抹整栏、⛔ 不加「刷新失败」细条）", async ({ page }) => {
      await page.clock.install();
      let failures = 0;
      page.on("response", (response) => {
        if (
          response.url().includes("/api/prediction/v1/sports/events") &&
          response.status() === 502
        ) {
          failures += 1;
        }
      });

      await page.goto("/en-US/prediction/sports");
      await expect(page.getByTestId("game-row-card")).toHaveCount(2);

      await page.clock.runFor(61_000);
      await expect.poll(() => failures).toBeGreaterThanOrEqual(1);
      await page.clock.runFor(10_000);
      await expect.poll(() => failures).toBeGreaterThanOrEqual(2);

      // 旧内容原封不动（两区都在），且没有任何错误文案
      await expect(page.getByTestId("game-row-card")).toHaveCount(2);
      await expect(page.getByTestId("futures-props-section")).toBeVisible();
      await expect(page.getByText(ERROR_COPY)).toHaveCount(0);
      await expect(page.getByTestId("sports-surface-empty")).toHaveCount(0);
    });
  });
});

/**
 * 三向盘（足球 Draw，票 04）。**几何那两条只有真浏览器量得到**：`DRAW` 居中、SPREAD / TOTAL 两格与
 * 队名两行齐平（jsdom 不做布局，组件测只数得出格数与次序）。
 */
test.describe("行式赛事卡 · 三向盘（足球 Draw）", () => {
  test.use({
    predictionMock: {
      // 浏览面 = BFF 归组后那份；`events`（gamma 直连面）= 主行 + 兄弟行**各自原样**，
      // 详情页得自己补那一发 `parent_event_id` 才拿得到两档（票 13）。
      surfaces: { sports: [SOCCER_THREE_WAY_EVENT] },
      events: [SOCCER_PARENT_EVENT, SOCCER_MORE_MARKETS_EVENT],
    },
  });

  /**
   * 🔴 这条同时是**存量缺陷的闸**：三向的每支都是一条 Yes/No 腿、也都满足 `isMoneyline` ⇒ 旧代码取
   * 「第一条 moneyline」在足球上把两侧印成 `Yes` / `No`（队伍资料全对不上）。链路只有这一层量得全：
   * 线格式下发 `groupItemTitle` → ACL 复原 → domain 按队名配对 + 取 Yes 侧价 → 三格渲染。
   */
  test("ML 列三格（DRAW 居中、中性）+ 队名不再印成 Yes/No", async ({ page }) => {
    await page.goto("/en-US/prediction/sports");

    const row = page.getByTestId("game-row-card").filter({ hasText: "Iwaki FC" });
    await expect(row).toHaveCount(1);
    // 队名走 `alias → 队名` 回落链（这两队没有 alias）
    await expect(row.getByText("Ventforet Kōfu", { exact: true }).first()).toBeVisible();
    await expect(row.getByText("Yes", { exact: true })).toHaveCount(0);
    await expect(row.getByText("No", { exact: true })).toHaveCount(0);

    // 三格 = 队 A / Draw / 队 B，各接**自己那条腿**的实时价（三本账逐条不同 ⇒ 接错立刻红；
    // 「取 Yes 侧、丢 No 侧」这一层由夹具的 token id 钉住：三条腿订的都是 `-y`）
    await expect(
      row
        .getByRole("link", { name: /^Moneyline/ })
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))),
    ).resolves.toEqual([
      "Moneyline Iwaki FC, 62¢",
      "Moneyline Draw, 29¢",
      "Moneyline Ventforet Kōfu, 38¢",
    ]);
    // Draw 格是中性档：队色遮罩只可能出现在两队那两格上（这两队夹具没给队色 ⇒ 一个都没有）
    await expect(row.getByTestId("team-accent-surface")).toHaveCount(0);
  });

  test("SPREAD / TOTAL 仍各两格（不补第三个 `—`），且与队名两行齐平", async ({ page }) => {
    await page.goto("/en-US/prediction/sports");

    const row = page.getByTestId("game-row-card").filter({ hasText: "Iwaki FC" });
    // 一行 = 左块 + 3 个 ML 格 + 2 + 2 = 8 个链接；`—` 一个都不该有（三档齐全）
    await expect(row.getByRole("link")).toHaveCount(8);
    await expect(row.getByText("—")).toHaveCount(0);

    // ⚠️ 三列的几何**同一次 evaluate 内量完**（分两次会落在不同帧上，是既有假红源）
    const geometry = await row.evaluate((article) => {
      const centersOf = (selector: string) =>
        [...article.querySelectorAll<HTMLElement>(selector)].map((el) => {
          const box = el.getBoundingClientRect();
          return Math.round(box.top + box.height / 2);
        });
      return {
        moneyline: centersOf('[data-testid="odds-column-moneyline"] > *'),
        spread: centersOf('[data-testid="odds-column-spread"] > *'),
        column: article
          .querySelector('[data-testid="odds-column-moneyline"]')!
          .getBoundingClientRect().height,
      };
    });

    // 顺带钉住量到的格数：选择器漂了会静默变成「零格全过」
    expect(geometry.moneyline).toHaveLength(3);
    expect(geometry.spread).toHaveLength(2);
    // 两格上下分居：首尾各与 ML 的首尾格齐平，中间那格的位置留给 DRAW 独占
    expect(geometry.spread[0]).toBeCloseTo(geometry.moneyline[0]!, 0);
    expect(geometry.spread[1]).toBeCloseTo(geometry.moneyline[2]!, 0);
    // 稿的三向体高 = 30×3 + 8×2（格压到 30 才塞得下三格）
    expect(geometry.column).toBeCloseTo(106, 0);
  });

  /**
   * 🔴 **环闭合**（票 13 · PRD H2）：足球那两档的数据**来自兄弟 event**，而详情页走的是另一条取数
   * （壳直连 gamma `/events?slug=`）⇒ 不补那一发 `parent_event_id`，用户点到的格子在落地页上就**不存在**。
   *
   * 这一层量得到、而 `gameOddsRingClosure.integration.test.ts` 量不到的那一半：**点击真的发生在
   * 用户点的那个元素上**，且落地页真的渲得出那一行——不是 `Market not found.`、也不是兄弟 event 的页。
   */
  test("点足球的 SPREAD 格 → 落到本行 event 详情页，且那一档真的在（⛔ 不是兄弟 event）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction/sports");

    const row = page.getByTestId("game-row-card").filter({ hasText: "Iwaki FC" });
    // 55¢ = 该 token 的 WS 实时价（本夹具的这两档没有专属 book ⇒ 走通用那本；REST 快照是 44¢）
    await row.getByRole("link", { name: "Spread Iwaki FC -1.5, 55¢" }).click();

    // 落地页 = **主行**的 slug（兄弟是 `…-more-markets`，点到那儿就是 `Market not found.`）
    await expect(page).toHaveURL(/\/prediction\/markets\/ucl-iwaki-vs-kofu$/);

    // 三档分组行齐全：ML 三条腿（自带腿名）+ Spread + Total —— 那两档只可能来自详情页自己补的那一发。
    // ⚠️ 走 `expect.poll` 而非 `expect(...allInnerTexts()).resolves`：后者**不重试**，而这一页要等
    // 落地导航 + 两发 gamma（slug 那发 + 归组那发）才渲得出行，一次性取到的恒是空数组。
    await expect
      .poll(() => page.getByTestId("outcome-row-label").allInnerTexts())
      .toEqual([
        "Iwaki FC",
        "Draw (Iwaki FC vs. Ventforet Kōfu)",
        "Ventforet Kōfu",
        "Spread -1.5",
        "Total 2.5",
      ]);
    // ⚠️ 这条必须在 poll **之后**：`toHaveCount(0)` 是「重试直到计数为 0」，紧跟导航写就是在页面还没渲
    // 任何东西时通过 ⇒ 恒绿。放到页面稳定之后，它才真的在说「落地的不是兄弟 event」。
    await expect(page.getByText("Market not found.")).toHaveCount(0);
  });
});
