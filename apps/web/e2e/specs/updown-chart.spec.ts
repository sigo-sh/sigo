import { expect, test } from "../fixtures/prediction";
import {
  AWAITING_UPDOWN_EVENT,
  CRYPTO_SURFACE_EVENTS,
  FUTURE_WINDOW_EVENTS,
  FUTURE_WINDOW_SLUG,
  GO_TO_LIVE_EVENTS,
  SETTLED_UPDOWN_EVENT,
} from "../mocks/predictionMock";

/**
 * updown 标的价格图（确定性层，ADR-0050/0051；票 05/06/07）。
 *
 * 只有真浏览器能抓这条**跨 provider 装配**：两条独立 WS（CLOB market channel + RTDS 行情）
 * + 自家代理 `/api/prediction/v1/crypto-price` + 真 domain 折算/累积/四态 → 曲线、参考线、
 * 四态读数、视图切换全装出来。低层单测各自都绿，但它们看不见「路由没兜 ⇒ 图静默画空」。
 *
 * 🔴 **一律断言曲线本身存在（path 的 `d` 非空），不能只断言容器存在。**
 * 本域前科：另一条特性线上图静默画空而测试全绿，单一根因是某个路由没 mock、
 * 正则不匹配该路径。故 mock 路由逐条对齐真实 URL 形状（含 method 与 host）。
 */

const UPDOWN_SLUG = "btc-up-or-down-today";
const UPDOWN_URL = `/en-US/prediction/markets/${UPDOWN_SLUG}`;

/**
 * 详情页按 slug 查 Gamma，而 mock 的 slug 查询走 `events`（默认 = trending 夹具，**不含 updown**）。
 * ⇒ 每个 describe 都要把 crypto 夹具喂进 `events`，否则页面渲「Market not found」、
 * 所有断言一起红得毫无线索。
 */
const WITH_UPDOWN_EVENT = { events: CRYPTO_SURFACE_EVENTS } as const;

/** 曲线的 `d` 属性——非空且含折线段才算真的画出来了。 */
async function curveLength(page: import("@playwright/test").Page): Promise<number> {
  return page
    .getByTestId("underlying-price-line")
    .evaluate((el) => (el.getAttribute("d") ?? "").length);
}

test.describe("updown 标的价格图", () => {
  test.use({ predictionMock: WITH_UPDOWN_EVENT });

  test("直播态：曲线 + 参考线 + 三件套读数全在（票 04/05）", async ({ page }) => {
    await page.goto(UPDOWN_URL);

    // 🔴 断言曲线**本身**存在，不是容器。
    await expect(page.getByTestId("underlying-price-chart")).toBeVisible();
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
    expect(await curveLength(page)).toBeGreaterThan(50);

    // 末端当前点标记（US 9）。
    await expect(page.getByTestId("underlying-price-cursor")).toBeAttached();

    // Price to Beat 参考线上屏（US 6/7）。
    await expect(page.getByTestId("beat-reference-line")).toBeAttached();

    // 三件套读数：Price to Beat + Current Price + 差值方向。
    await expect(page.getByTestId("price-to-beat")).toContainText("$65,869.35");
    await expect(page.getByTestId("underlying-current-price")).toBeVisible();
    await expect(page.getByTestId("beat-delta")).toBeVisible();

    // 直播徽标（服务端 phase 驱动，非客户端倒计时）。
    await expect(page.getByTestId("window-phase-live")).toBeVisible();
  });
});

test.describe("updown 未开始态", () => {
  // 🔴 `test.use` 作用于**整个 describe** —— 故未开始态必须自成一个 describe，
  // 否则上面那条直播态用例会被一起改成 pending（写在 describe 末尾也一样生效）。
  test.use({ predictionMock: { ...WITH_UPDOWN_EVENT, cryptoWindowPhase: "pending" } });

  test("beat 显 `—` 而非 0，无错误无 Retry，下单入口可用（US 14/15/27）", async ({ page }) => {
    // 本仓前科：`/book` 的 404 被一把 catch 归为 error ⇒ 已结算市场显示
    // 「取数失败 + 一个永远点不成功的 Retry」。同形状不得在这里重演。
    await page.goto(UPDOWN_URL);

    await expect(page.getByTestId("window-phase-pending")).toBeVisible();
    await expect(page.getByTestId("price-to-beat")).toHaveText("—");

    // 未开始 ⇒ 还没有 beat ⇒ 不画参考线，但**图照常**（曲线走无界范围看实时价流）。
    await expect(page.getByTestId("beat-reference-line")).toHaveCount(0);
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
    expect(await curveLength(page)).toBeGreaterThan(50);

    // 🔴 全页不得出现失败字样或 Retry 按钮。
    await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/failed to load|取数失败/i);

    // 下注开放：票据的两侧按钮都在。
    await expect(page.getByRole("button", { name: /^Up / })).toBeVisible();
  });
});

test.describe("updown 已到期未结算态", () => {
  test.use({
    predictionMock: {
      events: [AWAITING_UPDOWN_EVENT],
      cryptoWindowPhase: "awaiting",
    },
  });

  test("曲线冻结不清空 + 明确等待提示 + 撤下 Current Price（US 17/18）", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-up-or-down-awaiting");

    await expect(page.getByTestId("window-phase-awaiting")).toBeVisible();
    // 🔴 明确的等待提示——别让用户把「价已定、等链上结算」误读成页面卡住。
    await expect(page.getByTestId("window-awaiting-notice")).toBeVisible();

    // 曲线**冻结但不清空**：窗口内的点还在（不是空图、也不报错）。
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
    expect(await curveLength(page)).toBeGreaterThan(50);

    // 价已定 ⇒ 撤下还在跳的 Current Price。
    await expect(page.getByTestId("underlying-current-price")).toHaveCount(0);
    // Price to Beat 仍在（这一盘赌的是它）。
    await expect(page.getByTestId("price-to-beat")).not.toHaveText("—");
    // 不是错误态。
    await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);

    /*
     * 🔴 交易已终结但结果未落地 ⇒ 侧栏出**等待结算**卡，仍不给票据（Addendum 11）。
     * 这一态不是「结果是 —」，也不是「还能下单」——下的单必被拒。
     */
    await expect(page.getByTestId("market-closed-card")).toBeVisible();
    await expect(page.getByTestId("market-closed-outcome")).toContainText("Trading closed");
    await expect(page.getByTestId("prediction-ticket-submit")).toHaveCount(0);
  });
});

test.describe("updown 已结算态", () => {
  test.use({ predictionMock: { ...WITH_UPDOWN_EVENT, cryptoWindowPhase: "settled" } });

  test("Outcome + 最终价 + 差值（US 19）", async ({ page }) => {
    await page.goto(UPDOWN_URL);

    await expect(page.getByTestId("window-phase-settled")).toBeVisible();
    await expect(page.getByTestId("settled-readout")).toBeVisible();
    // 已结算撤下 Current Price（价已定，再显一个还在跳的数是在骗用户）。
    await expect(page.getByTestId("underlying-current-price")).toHaveCount(0);

    /*
     * 🔴 结论词只在**侧栏**出一次（Addendum 11）：主列答「为什么」（Final Price / 差值），
     * 侧栏答「谁赢」。这两条断言就是那个去重决策本身——谁把 `Outcome:` 加回主列，第二条立刻红。
     * 夹具：open 65866.568… → close 65900.452… ⇒ 越过起点线 ⇒ Up。
     */
    await expect(page.getByTestId("market-closed-outcome")).toContainText("Up");
    await expect(page.getByTestId("settled-readout")).not.toContainText("Outcome");

    // 盘已结束 ⇒ **不给下单票据**（此时下的单必被拒）。
    await expect(page.getByTestId("prediction-ticket-submit")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Up \d+¢$/ })).toHaveCount(0);
  });
});

test.describe("updown 已结算窗冷加载 = Outcome 卡（票 06 / PRD D3）", () => {
  test.use({
    predictionMock: { events: [SETTLED_UPDOWN_EVENT], cryptoWindowPhase: "settled" },
  });

  test("🔴 Price 档出结算卡且**图区一根曲线都没有**，Prob 档照常有真曲线（US 4/5/6/7）", async ({
    page,
  }) => {
    const historyQueries: URL[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/prices-history")) historyQueries.push(new URL(request.url()));
    });

    await page.goto("/en-US/prediction/markets/btc-up-or-down-settled");

    // 卡在位，且四项读数是真的（夹具：open 65869.348… → close 65900.452… ⇒ 越过起点线 ⇒ Up）。
    const card = page.getByTestId("window-outcome-card");
    await expect(card).toBeVisible();
    // 结论词归侧栏（Addendum 11）；本卡只留价格事实。
    await expect(page.getByTestId("market-closed-outcome")).toContainText("Up");
    await expect(card).not.toContainText("Outcome");
    await expect(page.getByTestId("outcome-card-final-price")).toHaveText("$65,900.45");
    await expect(page.getByTestId("outcome-card-price-to-beat")).toHaveText("$65,869.35");
    await expect(page.getByTestId("outcome-card-delta")).toContainText("31.10");

    // 🔴 **不画异源曲线**（ADR-0065 A-9.2）：图区不许出现任何曲线元素——
    // 这条断言就是那个决策本身，一旦有人「顺手补画历史」它会立刻红。
    await expect(page.getByTestId("underlying-price-line")).toHaveCount(0);
    await expect(page.getByTestId("underlying-price-chart")).toHaveCount(0);

    // 不是错误态（区别于「已结束」——后者不该长成一个点不动的 Retry）。
    await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
    // 已结束 ⇒ 侧栏是结束卡不是票据（Addendum 11）。
    await expect(page.getByTestId("market-closed-card")).toBeVisible();
    await expect(page.getByTestId("prediction-ticket-submit")).toHaveCount(0);

    // Prob 档照常有真曲线（概率历史是同源真数据，已结算窗也画得出来）。
    await page.getByTestId("view-toggle-prob").click();
    const probPath = page.getByTestId("probability-series-line").first();
    await expect(probPath).toBeAttached();
    expect(await probPath.evaluate((el) => el.getAttribute("d") ?? "")).toMatch(/^M.*L/);

    /*
     * 🔴 且这条概率历史是**按窗口区间**取的，不是 `interval`。mock 不认参数（照样回夹具）⇒
     * 只断言「有曲线」在真实环境里是假绿：`interval` 的终点恒是当下，一个两天前收的窗用
     * `interval=1h` 实测返 `{"history":[]}`。故直接盯请求本身——它才是这条决策的落点。
     */
    const query = historyQueries.at(-1)!;
    expect(query.searchParams.get("startTs")).not.toBeNull();
    expect(query.searchParams.get("endTs")).not.toBeNull();
    expect(query.searchParams.get("interval")).toBeNull(); // 官方 spec：两档互斥
  });
});

test.describe("updown 降级（US 24–26：降级是一等公民）", () => {
  test.use({ predictionMock: { ...WITH_UPDOWN_EVENT, failCryptoPrice: true } });

  test("🔴 代理 502 → 图仍有曲线、Price to Beat 显 `—`、下单可用", async ({ page }) => {
    // 这条锁死风险三层的第 ③ 层：Price to Beat 是**未文档化的私有 BFF**，
    // 它挂掉不该让整页跟着挂。
    await page.goto(UPDOWN_URL);

    // 图照常——曲线是另一条数据链（RTDS WS），与代理无关。
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
    expect(await curveLength(page)).toBeGreaterThan(50);

    // 读数降级成 `—`，**不是 0**、也不是错误态。
    await expect(page.getByTestId("price-to-beat")).toHaveText("—");
    await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);

    // 下单入口照常。
    await expect(page.getByRole("button", { name: /^Up / })).toBeVisible();
  });
});

test.describe("updown Price | Prob 两档切换（票 07）", () => {
  test.use({ predictionMock: WITH_UPDOWN_EVENT });

  test("🔴 两档的曲线都真实存在，且切回来不丢已累积的曲线（US 22/23）", async ({ page }) => {
    await page.goto(UPDOWN_URL);

    // Price 是默认档（US 22）。
    const priceTab = page.getByTestId("view-toggle-price");
    const probTab = page.getByTestId("view-toggle-prob");
    await expect(priceTab).toHaveAttribute("data-state", "on");

    // Price 档曲线真实存在。
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
    const before = await curveLength(page);
    expect(before).toBeGreaterThan(50);

    // 切到 Prob：🔴 断言**它的**曲线也真实存在，不是只断言选中态。
    await probTab.click();
    await expect(probTab).toHaveAttribute("data-state", "on");
    await expect(page.getByTestId("underlying-price-line")).toHaveCount(0);
    const probPath = page.getByTestId("probability-series-line").first();
    await expect(probPath).toBeAttached();
    // 断言是**折线**（含至少一个 `L` 段），而非一个退化成单点的 `M`。
    expect(await probPath.evaluate((el) => el.getAttribute("d") ?? "")).toMatch(/^M.*L/);

    // 切回 Price：曲线还在（订阅活在 body 里，不随图组件 unmount）。
    await priceTab.click();
    await expect(priceTab).toHaveAttribute("data-state", "on");
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
    expect(await curveLength(page)).toBeGreaterThanOrEqual(before);
  });
});

/**
 * 照稿重排后的顶卡（ADR-0065 A-18）。
 *
 * 🔴 这两条闸盯的是**新引入的互斥语义**，不是复读某个内联常量：稿把倒计时做成 header 行尾的大
 * 时钟，而回归入口占的是**同一个槽**。我们能这么排的唯一理由是「live 窗算不出 liveTargetSlug」
 * —— 哪天那条不成立（或有人把时钟改成 phase 无关），两件东西会当场叠在一起，而单测看不见。
 */
test.describe("updown 顶卡照稿重排（A-18）", () => {
  test.use({ predictionMock: WITH_UPDOWN_EVENT });

  test("直播态：标题旁 LIVE + 副标题 + 行尾大时钟，且**不出**回归入口", async ({ page }) => {
    await page.goto(UPDOWN_URL);

    // 副标题（D1）：窗口区间 + 结算源，两截都要在——只出半截等于把一条真信息渲成装饰。
    const subtitle = page.getByTestId("updown-window-subtitle");
    await expect(subtitle).toBeVisible();
    await expect(subtitle).toContainText("resolves on Chainlink");
    await expect(subtitle).toContainText(/\d{1,2}:\d{2}/);
    // 🔴 无时区缀：同页 chip / 倒计时 / 区间一律本地时区（偏离稿的 `ET`，见 A-18 记账表）。
    await expect(subtitle).not.toContainText(/GMT|UTC|\bET\b/);

    // 四态徽标住标题行那个槽（D4）——与副标题同属标题块。
    await expect(page.getByTestId("window-phase-live")).toBeVisible();

    // 行尾大时钟出（D3），且分段是**逐段**渲的（拿得到 MINS/SECS 两个单位标）。
    const clock = page.getByTestId("window-countdown-clock");
    await expect(clock).toBeVisible();
    await expect(clock).toContainText("MINS");
    await expect(clock).toContainText("SECS");

    // 🔴 互斥：live 窗不该同时出回归入口——两者共用行尾同一个槽。
    await expect(page.getByTestId("go-to-live")).toHaveCount(0);
  });
});

test.describe("updown 顶卡照稿重排 · 降级（A-18）", () => {
  // 未来窗 + crypto-window 代理挂：phase 取不到，而倒计时（走 Gamma 的 endDate）照样非空。
  test.use({ predictionMock: { events: FUTURE_WINDOW_EVENTS, failCryptoPrice: true } });

  test("🔴 代理挂 + 非 live 窗：大时钟**不许顶掉**回归入口", async ({ page }) => {
    await page.goto(`/en-US/prediction/markets/${FUTURE_WINDOW_SLUG}`);

    // 这一态里 phase 是 null（代理挂）⇒ 时钟的条件成立，但本页不是 live 窗。
    // 谁把行尾写回「clock 有就渲 clock」，用户在降级态下就没有任何一条路回到能交易的那一盘。
    await expect(page.getByTestId("go-to-live")).toBeVisible();
    await expect(page.getByTestId("window-countdown-clock")).toHaveCount(0);
  });
});

test.describe("updown 顶卡照稿重排 · 已结算（A-18）", () => {
  /*
   * 🔴 用 `GO_TO_LIVE_EVENTS` 而不是 `SETTLED_UPDOWN_EVENT`：后者的 slug（`btc-up-or-down-settled`）
   * **解不开成 Window slug** ⇒ `liveTargetSlug` 恒 null ⇒ 结束卡的整宽按钮本就不该出，
   * 拿它当夹具这条闸只会测出「一个不存在的按钮不存在」。前者的历史窗 slug 是真 daily 编码，
   * 且 `closed: true` + 1/0 价 ⇒ lifecycle 走 resolved 分支。
   */
  test.use({ predictionMock: { events: GO_TO_LIVE_EVENTS, cryptoWindowPhase: "settled" } });

  test("🔴 已结算态：大时钟撤下、槽让给回归入口；侧栏是 updown 专属结束卡", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/bitcoin-up-or-down-on-january-2-2020");

    await expect(page.getByTestId("window-phase-settled")).toBeVisible();
    // 时钟只属于直播态：价已定还在跳秒 = 骗用户这一盘还有变数（US 17/19 的同一条判据）。
    await expect(page.getByTestId("window-countdown-clock")).toHaveCount(0);

    /*
     * 侧栏换成 updown 专属结束卡（D8）：它比通用卡多一个整宽回归入口。这条断言就是「没退回
     * 复用 MarketClosedCard」的判据本身——那张卡没有按钮，改回去立刻红。
     */
    await expect(page.getByTestId("market-closed-card")).toBeVisible();
    await expect(page.getByTestId("closed-card-go-to-live")).toBeVisible();
    await expect(page.getByTestId("market-closed-outcome")).toContainText(/Up|Down/);
  });
});
