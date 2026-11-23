import { expect, test } from "../fixtures/prediction";
import {
  CRYPTO_SURFACE_EVENTS,
  GO_TO_LIVE_EVENTS,
  GO_TO_LIVE_LIVE_SLUG,
  UPDOWN_SIBLING_EVENTS,
} from "../mocks/predictionMock";

/**
 * updown **窗口切换条**（Instance strip，票 03；确定性层 ADR-0050/0051）。
 *
 * 只有真浏览器能抓这条**跨层装配**：BFF 端点 → headless 薄读 → 域层切片 → chip 渲染 →
 * **路由导航后整页跟着换窗**。低层单测各自都绿（codec / 切片 / 路由守卫都有），但它们看不见
 * 「URL 换了而页面读数没换」「mock 路由形状对不齐 ⇒ 行静默不渲染」这两类。
 *
 * 🔴 **一律断言「点了之后 URL 真的变 + 页面读数跟着变」**，不能只断言 chip 存在。
 * 前科：本仓另一条特性线上图**静默画空而测试全绿**，单一根因是 mock 路由没对齐真实 URL 形状。
 */

const ANCHOR_SLUG = "btc-up-or-down-today";
const ANCHOR_URL = `/en-US/prediction/markets/${ANCHOR_SLUG}`;
/** 锚 + 三个兄弟窗（前两格已结束、后一格未来）⇒ 行上排出 `-2 · -1 · 锚 · +1`。 */
const WITH_SIBLINGS = {
  events: [...CRYPTO_SURFACE_EVENTS, ...UPDOWN_SIBLING_EVENTS],
} as const;

/**
 * 「整页读数真的跟着换窗」的探针 = **卡内副标题的窗口区间**（A-18 D1）。
 *
 * 🔴 换过两次探针，两次都是被实测推翻的：
 * - 原先是图卡左上那个 `%Up` 大字 —— A-18 D2 把它删了（同一份读数在票据与盘口已各有一份）。
 * - 接着试过票据的 `Up 58¢` —— **不成立**：票据两侧订的是 `useLiveProbability`（WS 实时价），
 *   确定性层的 WS 桩对所有 token 回同一个价，于是三个窗的票据全印 `Up 62¢`，判别力为零。
 *
 * 副标题的区间是这一窗的**身份**（由该 event 自己的 `endDate` 推），切窗必变；`h1` 走
 * `useUpDownTitle` 在同系列各窗上逐字相同 ⇒ 拿标题当判据等于没断言。
 *
 * 断言写成「与切换前**不同**」而不是钉死某个字面时刻：区间是本地时区渲染的，钉字面会让这条闸
 * 在 CI 与本机的时区差上假红。
 */
function windowLabel(page: import("@playwright/test").Page) {
  return page.getByTestId("updown-window-subtitle");
}

/**
 * 行上真实排着的 8 格（pill 段 + chip 段，文档序 = oldest→newest）。
 *
 * 🔴 **「行不动」的唯一可观察形态**（strip-viewport PRD 副缝 1）：点击前后这个数组**逐字相等**。
 * 只断言被点那一格进了选中态是不够的——旧行为下它同样会有一格被选中，只是**别的格子全跑了**。
 */
async function rowSlugs(page: import("@playwright/test").Page): Promise<string[]> {
  return page
    .locator("[data-testid='instance-pill'], [data-testid='instance-chip']")
    .evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-slug") ?? ""));
}

/**
 * 满员的行（4 pill + 4 chip）出现之后再取基线。
 *
 * 🔴 **不等就取会拿到 `[]`**：取数回来之前整行不渲染，而 `[]` 与「行没动」在 `toEqual` 下
 * 长得一模一样 ⇒ 基线为空的那一版四条闸全红/或恒绿，两种都不是在测本票。
 */
async function fullRowSlugs(page: import("@playwright/test").Page): Promise<string[]> {
  await expect(page.getByTestId("instance-pill")).toHaveCount(4);
  await expect(page.getByTestId("instance-chip")).toHaveCount(4);
  return rowSlugs(page);
}

/** 行上那个选中格（chip 或 pill，恒只有一个）。 */
function anchorCell(page: import("@playwright/test").Page) {
  return page.locator("[data-testid='instance-strip'] [data-anchor='true']");
}

test.describe("updown Instance strip", () => {
  test.use({ predictionMock: WITH_SIBLINGS });

  test("落地时视口原点 = 锚 ⇒ 锚居 chip 第 3 格且是选中态，上一窗与下一窗同时可见", async ({
    page,
  }) => {
    await page.goto(ANCHOR_URL);

    const chips = page.getByTestId("instance-chip");
    await expect(chips).toHaveCount(4);
    // 🔴 **首次定位**（视口重算）时原点 = 锚 ⇒ 它落第 3 格：宽度分给信息量更大的历史侧
    // （strip-viewport PRD D4——「锚恒居第 3 格」那条已被推翻，只剩这一态还这么排）。
    await expect(chips.nth(2)).toHaveAttribute("data-slug", ANCHOR_SLUG);
    await expect(chips.nth(2)).toHaveAttribute("aria-current", "page");
    // 前两格 = 过去窗，第 4 格 = 未来窗（两侧同时在行内）。
    await expect(chips.nth(0)).toHaveAttribute("data-slug", "btc-up-or-down-prev-2");
    await expect(chips.nth(1)).toHaveAttribute("data-slug", "btc-up-or-down-prev-1");
    await expect(chips.nth(3)).toHaveAttribute("data-slug", "btc-up-or-down-next");

    // live 红点由客户端逐秒派生（`endMs > now` 里最早的那个 = 锚），且只有一个。
    const dots = page.getByTestId("instance-chip-live-dot");
    await expect(dots).toHaveCount(1);
    await expect(chips.nth(2).getByTestId("instance-chip-live-dot")).toBeVisible();
  });

  test("宽屏：`Price | Prob` 开关与切换条同排、收在行尾（设计稿 `UDWindowRow`）", async ({
    page,
  }) => {
    await page.goto(ANCHOR_URL);

    const stripBox = (await page.getByTestId("instance-strip").boundingBox())!;
    const toggleBox = (await page.getByTestId("view-toggle-price").boundingBox())!;
    // 同排：两者垂直中心对齐（另起一行的话差值会是整行高）。
    expect(
      Math.abs(toggleBox.y + toggleBox.height / 2 - (stripBox.y + stripBox.height / 2)),
    ).toBeLessThan(4);
    // 行尾：开关在切换条右侧。
    expect(toggleBox.x).toBeGreaterThan(stripBox.x + stripBox.width - 1);
  });

  test("🔴 点未来窗 chip → URL 真的变，且整页读数跟着变（不是只换了选中态）", async ({ page }) => {
    await page.goto(ANCHOR_URL);

    // 探针见 `windowLabel` 的说明。先记下锚窗的身份读数。
    await expect(windowLabel(page)).toBeVisible();
    const anchorLabel = (await windowLabel(page).textContent())!;

    await page.getByTestId("instance-chip").nth(3).click();

    // ① URL 换成兄弟 slug（可深链、可分享、前进后退天然工作）。
    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-next$/);
    // ② 页面读数跟着换窗：副标题换成那一盘的区间，而不是仍停在锚窗那个。
    await expect(windowLabel(page)).not.toHaveText(anchorLabel);
    // ③ 选中态与红点跟着走：新页的锚是 next（它现在成了第 3 格之后的那一格）。
    const anchorChip = page.locator("[data-testid='instance-chip'][data-anchor='true']");
    await expect(anchorChip).toHaveCount(1);
    await expect(anchorChip).toHaveAttribute("data-slug", "btc-up-or-down-next");
    await expect(anchorChip).toHaveAttribute("aria-current", "page");
    // 新页的 live 窗仍是原来那个锚（它 endMs 更早） ⇒ 红点落在前一格，不跟着选中态走。
    await expect(
      page
        .locator(`[data-testid='instance-chip'][data-slug='${ANCHOR_SLUG}']`)
        .getByTestId("instance-chip-live-dot"),
    ).toBeVisible();

    // ④ 浏览器后退回到锚窗，读数也跟着回来。
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/prediction/markets/${ANCHOR_SLUG}$`));
    await expect(windowLabel(page)).toHaveText(anchorLabel);
  });
});

/**
 * **Strip viewport**——「点哪激活哪、行不动」（strip-viewport PRD，supersedes 旧 D8a/D8c）。
 *
 * 域层已把「同一原点、不同锚 ⇒ 四段切片逐字恒等」钉死；这里只测**壳真的把它渲上去了**：
 * 一次真实点击之后行上排的格子没变、选中态落在手指刚点的那一格。
 */
test.describe("updown Instance strip —— Strip viewport（点哪激活哪）", () => {
  test.use({ predictionMock: WITH_SIBLINGS });

  test("🔴 主闸：点行上中间一格 chip ⇒ 八格逐字不动，选中态落在被点那一格", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(windowLabel(page)).toBeVisible();
    const anchorLabel = (await windowLabel(page).textContent())!;
    const before = await fullRowSlugs(page);

    /*
     * `-2`（chip 段第 1 格）：非最外侧 ⇒ 视口一步都不该动。
     * 🔴 **挑格子也是判据**：不能挑 `-1`——它的 `endDate` 是 `2020-01-01T00:00Z`，而锚窗是
     * `2099-01-01T00:00Z`，副标题**不印年份** ⇒ 两窗的区间文案逐字相同，「读数跟着换窗」那条会假红。
     */
    await page.getByTestId("instance-chip").nth(0).click();

    // ① 真换了窗（URL + 整页读数），不是只把高亮挪了一下。
    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-prev-2$/);
    await expect(windowLabel(page)).not.toHaveText(anchorLabel);
    // ② 🔴 行**逐字不动**——这就是大佬报的那个 bug 的判据本身。
    await expect.poll(async () => rowSlugs(page)).toEqual(before);
    // ③ 选中态就在鼠标刚点的那个位置（chip 段第 1 格），且全行只有一个选中格。
    await expect(anchorCell(page)).toHaveCount(1);
    await expect(page.getByTestId("instance-chip").nth(0)).toHaveAttribute("data-anchor", "true");
    await expect(page.getByTestId("instance-chip").nth(0)).toHaveAttribute("aria-current", "page");
  });

  test("连点三格：每次都落在被点那一格，行始终不动", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    const before = await fullRowSlugs(page);

    // 三格全在可见 8 格内、且都不是最外侧（pill 第 2 格 / chip 第 1 格 / chip 第 2 格）。
    for (const [testId, index, slug] of [
      ["instance-pill", 1, "btc-up-or-down-prev-5"],
      ["instance-chip", 0, "btc-up-or-down-prev-2"],
      ["instance-chip", 1, "btc-up-or-down-prev-1"],
    ] as const) {
      await page.getByTestId(testId).nth(index).click();
      await expect(page).toHaveURL(new RegExp(`/prediction/markets/${slug}$`));
      await expect(anchorCell(page)).toHaveAttribute("data-slug", slug);
      expect(await rowSlugs(page)).toEqual(before);
    }
  });

  test("点胜负 pill ⇒ 选中态落在那个圆盘上（涨跌色仍在），行不动", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    const before = await fullRowSlugs(page);

    const pill = page.getByTestId("instance-pill").nth(2);
    await pill.click();

    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-prev-4$/);
    expect(await rowSlugs(page)).toEqual(before);
    // 选中态在 pill 上 ⇒ chip 段此刻**一格都不选中**（旧行为里选中态必然被拽回 chip 第 3 格）。
    await expect(pill).toHaveAttribute("data-anchor", "true");
    await expect(page.locator("[data-testid='instance-chip'][data-anchor='true']")).toHaveCount(0);
    // 🔴 描边环不许把涨跌色抹掉：`data-outcome` 仍是它自己的方向（US 7）。
    await expect(pill).toHaveAttribute("data-outcome", "up");
  });

  test("点行上**最外侧**一格 ⇒ 行只移 1 格，被点那格退到外数第 2 格（可继续同向连走）", async ({
    page,
  }) => {
    await page.goto(ANCHOR_URL);
    const before = await fullRowSlugs(page);

    // chip 段最后一格 = 行的最右端 ⇒ 边缘推进。
    await page.getByTestId("instance-chip").nth(3).click();
    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-next$/);

    // 行整体朝新方向走了**恰好一格**（判据落在「排了什么」上，不是原点常量）。
    await expect
      .poll(async () => rowSlugs(page))
      .toEqual([...before.slice(1), "btc-up-or-down-next-2"]);
    // 被点那格退到外数第 2 格 ⇒ 它右边又有了一格可去。
    const after = await rowSlugs(page);
    expect(after[after.length - 2]).toBe("btc-up-or-down-next");
    await expect(anchorCell(page)).toHaveAttribute("data-slug", "btc-up-or-down-next");
  });

  test("从 `More▾` 选一条（视口外）⇒ 视口重算，那条落到 chip 第 3 格并被选中", async ({ page }) => {
    await page.goto(ANCHOR_URL);

    await page.getByTestId("instance-more-menu").click();
    await page.getByTestId("instance-menu-item").nth(0).click();

    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-next-2$/);
    // 视口重算（锚落在可见 8 格之外）⇒ 原点 = 锚 ⇒ 它回到 chip 第 3 格。
    await expect(page.getByTestId("instance-chip").nth(2)).toHaveAttribute(
      "data-slug",
      "btc-up-or-down-next-2",
    );
    await expect(anchorCell(page)).toHaveAttribute("data-slug", "btc-up-or-down-next-2");
  });

  test("深链进任意窗 ⇒ 行展示**那个窗**的邻域并选中它（不是 live 窗的邻域）", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-up-or-down-prev-8");

    await expect(page.getByTestId("instance-chip").nth(2)).toHaveAttribute(
      "data-slug",
      "btc-up-or-down-prev-8",
    );
    await expect(anchorCell(page)).toHaveAttribute("data-slug", "btc-up-or-down-prev-8");
  });
});

test.describe("updown Instance strip —— 胜负 pill 段（票 04）", () => {
  test.use({ predictionMock: WITH_SIBLINGS });

  test("四个 pill 排在 chip 左侧，覆盖 `-6..-3` ⇒ 与 chip 段**一格都不重叠**（订正官网 bug）", async ({
    page,
  }) => {
    await page.goto(ANCHOR_URL);

    const pills = page.getByTestId("instance-pill");
    await expect(pills).toHaveCount(4);
    // 方向与 chip 同为 oldest→newest（官网那段是反的）。
    await expect(pills.nth(0)).toHaveAttribute("data-slug", "btc-up-or-down-prev-6");
    // 🔴 交界处：最后一个 pill 是 `-3`、第一个 chip 是 `-2` ⇒ 两段一格都不重叠。
    // （集合求交那半留在域层单测里——能在低层抓的 bug 不上高层，ADR-0051。）
    await expect(pills.nth(3)).toHaveAttribute("data-slug", "btc-up-or-down-prev-3");
    await expect(page.getByTestId("instance-chip").nth(0)).toHaveAttribute(
      "data-slug",
      "btc-up-or-down-prev-2",
    );
  });

  test("`data-outcome` 即图标方向（结算了才有方向），🔴 已结束但**未结算**的旧窗显中性（US 8）", async ({
    page,
  }) => {
    await page.goto(ANCHOR_URL);

    const pills = page.getByTestId("instance-pill");
    await expect(pills.nth(0)).toHaveAttribute("data-outcome", "down");
    await expect(pills.nth(1)).toHaveAttribute("data-outcome", "up");
    await expect(pills.nth(2)).toHaveAttribute("data-outcome", "up");
    // `prev-3` = closed:false + 最后成交价 `["0.0005","0.9995"]` ⇒ **不瞎猜方向**。
    await expect(pills.nth(3)).toHaveAttribute("data-outcome", "none");
  });

  test("pill 可点，导航行为与 chip 一致（URL 真变 + 页面读数跟着换窗）", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(windowLabel(page)).toBeVisible();
    const anchorLabel = (await windowLabel(page).textContent())!;

    await page.getByTestId("instance-pill").nth(2).click();

    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-prev-4$/);
    // 读数跟着换窗。目标窗**已结算** ⇒ 再取一个只属于该态的正向证据（侧栏结束卡）：
    // 只留「区间变了」的话，页面渲成 not-found 也照样绿。
    await expect(windowLabel(page)).not.toHaveText(anchorLabel);
    await expect(page.getByTestId("market-closed-card")).toBeVisible();
    // 选中态落到新锚上——这一行始终与它所导航的页面自洽。**锚留在 pill 段**（视口不动，
    // strip-viewport PRD D7）：这条从前断言的是「选中态回到 chip 第 3 格」，那正是本轮推翻的行为。
    await expect(anchorCell(page)).toHaveAttribute("data-slug", "btc-up-or-down-prev-4");
  });
});

test.describe("updown Instance strip —— `Past▾` / `More▾` 两个下拉（票 05）", () => {
  test.use({ predictionMock: WITH_SIBLINGS });

  test("行上放不下的窗**全部**进对应下拉：`Past▾` 吃 pill 段之前、`More▾` 吃 chip 段之后", async ({
    page,
  }) => {
    await page.goto(ANCHOR_URL);

    await page.getByTestId("instance-past-menu").click();
    const pastItems = page.getByTestId("instance-menu-item");
    // `-12..-7` 全在，**不分页**（同 `More▾`）。
    await expect(pastItems).toHaveCount(6);
    // oldest→newest，与行上两段同向（官网那两段方向相反，我们不抄）。
    await expect(pastItems.nth(0)).toHaveAttribute("data-slug", "btc-up-or-down-prev-12");
    await expect(pastItems.nth(5)).toHaveAttribute("data-slug", "btc-up-or-down-prev-7");
    // 胜负图标复用 pill 那张表 ⇒ `data-outcome` 即方向。
    await expect(pastItems.nth(0)).toHaveAttribute("data-outcome", "up");
    await expect(pastItems.nth(1)).toHaveAttribute("data-outcome", "down");
    // 时间标签（本地时区，`Intl` 出——不进 catalog）。
    await expect(pastItems.nth(0)).not.toBeEmpty();
    await page.keyboard.press("Escape");

    await page.getByTestId("instance-more-menu").click();
    const moreItems = page.getByTestId("instance-menu-item");
    // `+2..+12` 全在，**不分页**（B10：分页会把一个导航控件变成一个数据面）。
    await expect(moreItems).toHaveCount(11);
    await expect(moreItems.nth(0)).toHaveAttribute("data-slug", "btc-up-or-down-next-2");
    await expect(moreItems.nth(10)).toHaveAttribute("data-slug", "btc-up-or-down-next-12");
    // 未来窗还没有结果 ⇒ 中性，**不瞎猜方向**（US 8）。
    await expect(moreItems.nth(0)).toHaveAttribute("data-outcome", "none");
  });

  /**
   * 🔴 本仓前科：Radix 浮层被 `react-remove-scroll` 掐死滚轮（已在 uikit `PopoverContent` 修过一次，
   * `prediction-account.spec.ts`「Tokens 下拉」是那道红绿环）。`DropdownMenuContent` 那一份**当时没修**
   * ——因为既有用它的下拉都短到不需要滚。`More▾` 是第一个长到会溢出的，所以这条必须现验。
   *
   * ⚠️ 断言必须用**滚轮**：键盘 ↓ 与拖滚动条都不走 wheel，bug 存在时它们照样绿。
   */
  test("🔴 `More▾` 长列表能用滚轮滚（浮层 scroll-lock 不许掐死自己）", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 520 });
    await page.goto(ANCHOR_URL);
    await page.getByTestId("instance-more-menu").click();

    const menu = page.locator("[data-slot=dropdown-menu-content]");
    await expect(menu).toBeVisible();
    // 先确认它**确实溢出**了——否则 scrollTop 恒 0，测的是「没内容可滚」而不是「滚不动」。
    expect(await menu.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);

    // wheel 按指针位置派发 ⇒ 必须先把指针移到浮层上。
    await menu.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(async () => menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });

  test("🔴 点下拉里的条目 → URL 真的变，且整页读数跟着变", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(windowLabel(page)).toBeVisible();
    const anchorLabel = (await windowLabel(page).textContent())!;

    await page.getByTestId("instance-more-menu").click();
    await page.getByTestId("instance-menu-item").nth(0).click();

    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-next-2$/);
    // 副标题换成那一盘的区间，锚窗那个不该还在页面上。
    await expect(windowLabel(page)).not.toHaveText(anchorLabel);
    // 选中态跟着落到新锚上——这一行始终与它所导航的页面自洽。
    await expect(page.locator("[data-testid='instance-chip'][data-anchor='true']")).toHaveAttribute(
      "data-slug",
      "btc-up-or-down-next-2",
    );
  });

  test("🔴 下拉为空就**不渲染那个按钮**（不给一个点开是空的下拉）", async ({ page }) => {
    // 深链到最旧那个窗：它前面一格都没有 ⇒ pill 段与 `Past▾` 一起消失，`More▾` 照常在。
    await page.goto("/en-US/prediction/markets/btc-up-or-down-prev-12");

    await expect(page.getByTestId("instance-strip")).toBeVisible();
    await expect(page.getByTestId("instance-past-menu")).toHaveCount(0);
    await expect(page.getByTestId("instance-pill")).toHaveCount(0);
    await expect(page.getByTestId("instance-more-menu")).toBeVisible();
  });
});

/**
 * 带内几何——**全部按带内坐标算**（`offsetLeft`，带是 `relative` ⇒ 它就是格子的 `offsetParent`）：
 * 拿视口坐标算会把页面本身的滚动也算进来。
 */
async function bandGeometry(
  page: import("@playwright/test").Page,
  slug?: string,
): Promise<{ start: number; end: number; scrollLeft: number; clientWidth: number }> {
  return page.getByTestId("instance-strip-band").evaluate((el, target) => {
    const cell = el.querySelector<HTMLElement>(
      target === undefined ? "[data-anchor='true']" : `[data-slug='${target}']`,
    )!;
    return {
      start: cell.offsetLeft,
      end: cell.offsetLeft + cell.offsetWidth,
      scrollLeft: el.scrollLeft,
      clientWidth: el.clientWidth,
    };
  }, slug);
}

/** 选中项中心与带中心的距离（居中 ⇒ ≈0）。 */
async function anchorCenterOffset(page: import("@playwright/test").Page): Promise<number> {
  const g = await bandGeometry(page);
  return Math.abs((g.start + g.end) / 2 - (g.scrollLeft + g.clientWidth / 2));
}

test.describe("updown Instance strip —— 窄屏横滚（375px，D9b / US 36/37）", () => {
  test.use({ predictionMock: WITH_SIBLINGS, viewport: { width: 375, height: 900 } });

  test("整行横滚不换行、不截断，且选中项自动滚到可视区中央", async ({ page }) => {
    await page.goto(ANCHOR_URL);

    const band = page.getByTestId("instance-strip-band");
    await expect(band).toBeVisible();
    // ① 真的在横滚（内容比带宽），而不是换行成一坨或被裁掉。
    const metrics = await band.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollLeft: el.scrollLeft,
      height: el.getBoundingClientRect().height,
    }));
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
    // 单行：带高 ≈ 一个 chip 的高度（换行了就会翻倍）。
    expect(metrics.height).toBeLessThan(50);

    // ② 挂载即把选中项滚到中央（不是停在 0）。
    expect(metrics.scrollLeft).toBeGreaterThan(0);
    const centered = await band.evaluate((el) => {
      const anchor = el.querySelector<HTMLElement>("[data-anchor='true']")!;
      const bandBox = el.getBoundingClientRect();
      const anchorBox = anchor.getBoundingClientRect();
      return Math.abs(anchorBox.left + anchorBox.width / 2 - (bandBox.left + bandBox.width / 2));
    });
    // 容 2px：亚像素布局 + 居中公式的取整。
    expect(centered).toBeLessThan(2);

    // ③ 两端渐隐：滚在中段 ⇒ 两侧都还有内容 ⇒ 掩码两端都收。
    await expect(band).toHaveCSS("mask-image", /linear-gradient/);

    // ④ 两个下拉留在带外 ⇒ 横滚到哪都够得着。
    await expect(page.getByTestId("instance-past-menu")).toBeVisible();
    await expect(page.getByTestId("instance-more-menu")).toBeVisible();
  });

  /**
   * 🔴 **主闸（票 03 / PRD D9）**：窄屏点一格，带**不因这次点击而滚动**。
   *
   * 这条**订正**了从前那条「切窗之后选中项重新居中」——那正是本票要推翻的行为：
   * 点一格 ⇒ 锚变 ⇒ 带重新居中 ⇒ 内容在手指底下滑走，是大佬报的那个 bug 在小屏上的同一个病。
   */
  test("🔴 点行上一格 ⇒ 选中项本来可见 ⇒ `scrollLeft` 一个像素都不动", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(page.getByTestId("instance-chip")).toHaveCount(4);

    /*
     * 先把带滑到「目标格贴左缘」——**这一步不能省**：375px 下带里只装得下两格左右，
     * 落地居中之后目标格根本不完整可见，而 Playwright 会在点击前自己先把它滚进来（还滚成居中）
     * ⇒ 那时量到的「滚动了」是测试自己造的，不是被测行为。
     */
    const target = "btc-up-or-down-prev-2";
    const band = page.getByTestId("instance-strip-band");
    await band.evaluate((el, slug) => {
      el.scrollLeft = el.querySelector<HTMLElement>(`[data-slug='${slug}']`)!.offsetLeft;
    }, target);

    // 前提断言：目标格此刻**整个**在视区里（不成立的话这条测的是别的东西）。
    const before = await bandGeometry(page, target);
    expect(before.start).toBe(before.scrollLeft);
    expect(before.end).toBeLessThanOrEqual(before.scrollLeft + before.clientWidth);

    await page.locator(`[data-testid='instance-chip'][data-slug='${target}']`).click();

    // 等到「换窗真的发生完」（URL + 选中态都落到那一格）再量，否则量的是滚动前那一帧。
    await expect(page).toHaveURL(new RegExp(`/prediction/markets/${target}$`));
    await expect(anchorCell(page)).toHaveAttribute("data-slug", target);
    expect((await bandGeometry(page, target)).scrollLeft).toBe(before.scrollLeft);
  });

  test("边缘推进 ⇒ 行走 1 格而带**不重新居中**（选中项仍完整可见）", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(page.getByTestId("instance-chip")).toHaveCount(4);

    // 行上最右那格 ⇒ 视口朝未来推 1 格。这条**不断言 `scrollLeft` 逐字不动**：
    // 那一格在带的右缘、Playwright 点击前会先把它滚进视区 ⇒ 判据只能落在「有没有居中」上。
    await page.getByTestId("instance-chip").nth(3).click();
    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-next$/);
    await expect(anchorCell(page)).toHaveAttribute("data-slug", "btc-up-or-down-next");

    const after = await bandGeometry(page);
    // ① 仍完整可见（推完之后它退到外数第 2 格，本来就在视区里 ⇒ 一格都不该滚）。
    expect(after.start).toBeGreaterThanOrEqual(after.scrollLeft - 1);
    expect(after.end).toBeLessThanOrEqual(after.scrollLeft + after.clientWidth + 1);
    // ② 没有被拽回正中（旧行为在这里是 <2px）。它贴着右缘 ⇒ 偏移量接近「完整可见时的最大值」
    //    `(带宽 − 格宽) / 2`；375px 下带里只装得下两格，这个上限本身就只有几十像素。
    expect(await anchorCenterOffset(page)).toBeGreaterThan(10);
  });

  /**
   * 两档里的「最小滚动」那一档：选中项**不可见**时才滚，且只滚到它刚好贴边。
   *
   * 🔴 起手要先把带滑走（手指在小屏上本来就会滑），并且**只能用键盘回车导航**：
   * `click()` 会让 Playwright 先把目标滚进视区，那时被测的路径根本不会执行。
   */
  test("选中项跑出可视区 ⇒ 最小滚动把它露出来（贴边，不居中）", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(page.getByTestId("instance-chip")).toHaveCount(4);
    const band = page.getByTestId("instance-strip-band");

    await band.evaluate((el) => {
      el.scrollLeft = 0;
    });
    // 滑到最左之后，锚右边那一格落在视区外——这就是本条要测的起手式。
    const target = "btc-up-or-down-prev-1";
    const before = await bandGeometry(page, target);
    expect(before.end).toBeGreaterThan(before.clientWidth);

    await page
      .locator(`[data-testid='instance-chip'][data-slug='${target}']`)
      .evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(new RegExp(`/prediction/markets/${target}$`));
    await expect(anchorCell(page)).toHaveAttribute("data-slug", target);
    const after = await bandGeometry(page);
    // 刚好贴右缘 = 最小位移的唯一形态（多滚一点就不是「最小」了，居中更是差着上百像素）。
    expect(Math.abs(after.end - (after.scrollLeft + after.clientWidth))).toBeLessThan(2);
  });

  test("视口重算（从 `More▾` 里选一条）⇒ 选中项**居中**（既有意图保留）", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(page.getByTestId("instance-chip")).toHaveCount(4);

    await page.getByTestId("instance-more-menu").click();
    await page.getByTestId("instance-menu-item").nth(0).click();
    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-next-2$/);
    await expect(anchorCell(page)).toHaveAttribute("data-slug", "btc-up-or-down-next-2");

    await expect.poll(async () => anchorCenterOffset(page)).toBeLessThan(2);
  });

  test("带宽变化（转屏 / 拖动窗口）⇒ 重新居中（这一档维持现状）", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(page.getByTestId("instance-chip")).toHaveCount(4);

    // 先手滑一把把选中项推离正中（不用点击造这个起手式：Playwright 点击前的自动滚动
    // 会把目标格滚成居中，那样「偏离正中」这个前提当场就不成立了）。
    await page.getByTestId("instance-strip-band").evaluate((el) => {
      el.scrollLeft = 0;
    });
    expect(await anchorCenterOffset(page)).toBeGreaterThan(20);

    // 带宽变了：旧的 `scrollLeft` 在新宽度下既不居中、端点判断也可能翻面 ⇒ 重新居中。
    // 🔴 **往宽了拖，且只拖一点点**（实测挑出来的两条边界）：
    //    - 页面自身有最小宽度，375 → 320 时带宽一个像素都不变（153 → 153）⇒ 那样等于在测
    //      「宽度没变时不居中」，与本条要证的正好相反；
    //    - 拖到 500 则带宽 269 而内容 460 ⇒ 锚要居中得滚到 279、被浏览器钳在 191，
    //      「居中」在那个宽度下**物理上做不到**，断言必假红。
    await page.setViewportSize({ width: 420, height: 900 });
    await expect.poll(async () => anchorCenterOffset(page)).toBeLessThan(2);
  });

  /**
   * 🔴 渐隐的另一半：**不常开**。常开会把「左边没有更多了」渲成「左边还有」——
   * 而 `toHaveCSS(/linear-gradient/)` 那条对常开与四态开关**看起来一模一样**，
   * 只有这条能把它们分开。
   */
  test("🔴 渐隐按滚动位置开关：滚到最左只淡右端，内容放得下时一端都不淡", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    const band = page.getByTestId("instance-strip-band");
    await expect(band).toHaveCSS("mask-image", /linear-gradient/);

    // 滚到最左：左端已到头 ⇒ 掩码只剩右端那一段（左端不带 transparent 起手）。
    await band.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await expect
      .poll(async () => band.evaluate((el) => getComputedStyle(el).maskImage))
      .toMatch(/^linear-gradient\(to right, rgb\(0, 0, 0\)/);

    // 宽屏放得下整行 ⇒ **一端都不淡**（`mask-image: none`）。
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect
      .poll(async () => band.evaluate((el) => getComputedStyle(el).maskImage))
      .toBe("none");
  });

  test("`Price | Prob` 开关在窄屏另起一行（宽屏在行尾）", async ({ page }) => {
    await page.goto(ANCHOR_URL);

    const strip = page.getByTestId("instance-strip");
    const toggle = page.getByTestId("view-toggle-price");
    const stripBox = (await strip.boundingBox())!;
    const toggleBox = (await toggle.boundingBox())!;
    // 另起一行 = 开关整体落在切换条下方。
    expect(toggleBox.y).toBeGreaterThanOrEqual(stripBox.y + stripBox.height);
  });
});

test.describe("updown `?view=` 进 URL（票 07 / D9c）", () => {
  test.use({ predictionMock: WITH_SIBLINGS });

  test("🔴 深链带 `?view=prob` → 落地即 Prob 档，且**跨一次切窗导航后仍然是 prob**（US 23/24）", async ({
    page,
  }) => {
    await page.goto(`${ANCHOR_URL}?view=prob`);

    // 落地即 Prob（这一条就是「刷新 / 分享不丢视图」）。
    await expect(page.getByTestId("view-toggle-prob")).toHaveAttribute("data-state", "on");
    await expect(page.getByTestId("underlying-price-line")).toHaveCount(0);
    const anchorLabel = (await windowLabel(page).textContent())!;

    // 切窗是**真路由导航**（组件重挂）⇒ 这一档若不在 URL 里，它必然被打回默认 Price。
    await page.getByTestId("instance-chip").nth(3).click();
    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-next\?view=prob$/);
    await expect(page.getByTestId("view-toggle-prob")).toHaveAttribute("data-state", "on");
    // 新页读数确实换了窗（否则这条测的只是「URL 没变」）。
    await expect(windowLabel(page)).not.toHaveText(anchorLabel);
  });

  test("点开关写进 URL，且**不新增 history 条目**（用 replace）", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    const before = await page.evaluate(() => history.length);

    await page.getByTestId("view-toggle-prob").click();
    await expect(page).toHaveURL(`${ANCHOR_URL}?view=prob`);
    // 切回默认档 ⇒ URL 干净（不留 `?view=price` 这种噪音）。
    await page.getByTestId("view-toggle-price").click();
    await expect(page).toHaveURL(ANCHOR_URL);

    // 两次切换都是 replace ⇒ 后退键不必按两下才退得出这一页。
    expect(await page.evaluate(() => history.length)).toBe(before);
  });

  test("非法值回落默认 Price 档", async ({ page }) => {
    await page.goto(`${ANCHOR_URL}?view=bogus`);

    await expect(page.getByTestId("view-toggle-price")).toHaveAttribute("data-state", "on");
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
  });
});

test.describe("updown 切窗不再整页 Loading（Addendum 12）", () => {
  /** 目标窗慢 1.5s 回 ⇒ 「半拍」有可断言的宽度（= 用户点得比网络快、预取没打热那个场景）。 */
  test.use({ predictionMock: { ...WITH_SIBLINGS, slowEventSlugs: ["btc-up-or-down-next"] } });

  test("🔴 切窗全程不出整页 spinner，且切换条一次都没被拆掉", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(windowLabel(page)).toBeVisible();
    const anchorLabel = (await windowLabel(page).textContent())!;

    /**
     * 🔴 判据必须是 **MutationObserver**，不能是采样断言：整页 spinner 那个分支可以只活一次
     * commit（一帧都不到），`expect.poll` 与截图都抓不到它——而 observer 连没画出来的那次
     * DOM 变动也记得下来。同理「切换条被拆掉」：`isLoading` 分支会把整棵 body 摘下来，
     * 而拆掉的正是用户手指底下那个控件（曲线 buffer / 盘口 WS 也随之重建）。
     */
    await page.evaluate(() => {
      const probe = { spinner: false, stripRemoved: false };
      (window as unknown as { __switchProbe: typeof probe }).__switchProbe = probe;
      const hit = (node: Node, selector: string): boolean =>
        node instanceof Element &&
        (node.matches(selector) || node.querySelector(selector) !== null);
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (hit(node, "[data-testid='detail-page-loading']")) probe.spinner = true;
          }
          for (const node of record.removedNodes) {
            if (hit(node, "[data-testid='instance-strip']")) probe.stripRemoved = true;
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });

    await page.getByTestId("instance-chip").nth(3).click();
    // 等新窗读数真的落地（否则这条测的只是「点了之后 1ms 内还没塌」）。
    await expect(windowLabel(page)).not.toHaveText(anchorLabel, { timeout: 10_000 });

    expect(
      await page.evaluate(() => (window as unknown as { __switchProbe: unknown }).__switchProbe),
    ).toEqual({ spinner: false, stripRemoved: false });
  });

  test("🔴 半拍里：选中态已经跟着点击走，而旧读数标成在刷新且**不可交互**", async ({ page }) => {
    await page.goto(ANCHOR_URL);
    await expect(windowLabel(page)).toBeVisible();
    const anchorLabel = (await windowLabel(page).textContent())!;

    await page.getByTestId("instance-chip").nth(3).click();

    /**
     * ① + ② 必须在**同一瞬间**同时成立，故合成一次 evaluate 去 poll：
     *
     * 🔴 分成两条 `toHaveAttribute` 是测不出「立即」的——两条断言各自会 poll 到 5s，
     * 而数据 1.5s 就落地了 ⇒ 即便锚是等数据才移动的（旧写法），第一条也会「后来」变绿。
     * 要求「锚已是新窗」与「侧栏仍在刷新」同时为真，才真的钉住了「锚跟 URL 走、不等数据」。
     */
    await expect
      .poll(async () =>
        page.evaluate(() => ({
          anchor: document
            .querySelector("[data-testid='instance-chip'][data-anchor='true']")
            ?.getAttribute("data-slug"),
          // 全局导航也是 <aside>（app-sidebar，排在 DOM 前面）⇒ 排除它，只认票据侧栏。
          sidebarBusy: document
            .querySelector("aside:not([data-testid='app-sidebar'])")
            ?.getAttribute("aria-busy"),
        })),
      )
      .toEqual({ anchor: "btc-up-or-down-next", sidebarBusy: "true" });

    // 🔴 **不只是变灰**：票据此刻挂的还是上一窗的 tokenId，能点就等于放着让用户下错盘。
    const sidebar = page.locator("aside:not([data-testid='app-sidebar'])");
    await expect(sidebar).toHaveCSS("pointer-events", "none");
    // ③ 切换条自己**不吃**这一态——它是用户正在用的控件，灰掉等于把「点了没反应」重做一遍。
    await expect(page.getByTestId("instance-strip")).not.toHaveAttribute("aria-busy", "true");

    // ④ 数据落地后这一态干净地退掉（不留一个永久变灰的侧栏）。
    await expect(windowLabel(page)).not.toHaveText(anchorLabel, { timeout: 10_000 });
    await expect(sidebar).not.toHaveAttribute("aria-busy", "true");
    await expect(sidebar).toHaveCSS("pointer-events", "auto");
  });

  test("首次进页仍然要 Loading（这一条是「只有首次才 Loading」的另一半）", async ({ page }) => {
    // 深链到慢那一窗 ⇒ 没有上一份数据可留 ⇒ placeholder 不存在 ⇒ 整页 spinner 照旧。
    await page.goto("/en-US/prediction/markets/btc-up-or-down-next");

    await expect(page.getByTestId("detail-page-loading")).toBeVisible();
    // 且它会正常退场（不是卡在 loading）。
    await expect(windowLabel(page)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("detail-page-loading")).toHaveCount(0);
  });
});

test.describe("updown `?side=` 进 URL（Addendum 12）", () => {
  test.use({ predictionMock: WITH_SIBLINGS });

  test("🔴 切侧写进 URL，并**跨切窗保留**（他在看 Down，切下一窗不该被拽回 Up）", async ({
    page,
  }) => {
    await page.goto(ANCHOR_URL);

    await page.getByRole("button", { name: /^Trade Down$/ }).click();
    await expect(page).toHaveURL(`${ANCHOR_URL}?side=down`);

    await page.getByTestId("instance-chip").nth(3).click();
    await expect(page).toHaveURL("/en-US/prediction/markets/btc-up-or-down-next?side=down");
    // 新页真的还在 Down 侧（只断 URL 会漏掉「参在但没被读」那种）。
    await expect(page.getByRole("button", { name: /^Trade Down$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("两个视图态互不擦除；切回默认侧 ⇒ URL 干净；均不新增 history 条目", async ({ page }) => {
    await page.goto(`${ANCHOR_URL}?view=prob`);
    const before = await page.evaluate(() => history.length);

    await page.getByRole("button", { name: /^Trade Down$/ }).click();
    // 🔴 换选侧不许把 `?view=` 抹掉（两个写路径共用同一个归一化器，正是为了这条）。
    await expect(page).toHaveURL(`${ANCHOR_URL}?view=prob&side=down`);

    await page.getByRole("button", { name: /^Trade Up$/ }).click();
    await expect(page).toHaveURL(`${ANCHOR_URL}?view=prob`);

    expect(await page.evaluate(() => history.length)).toBe(before);
  });

  test("非法值回落默认 Up 侧", async ({ page }) => {
    await page.goto(`${ANCHOR_URL}?side=sideways`);

    await expect(page.getByRole("button", { name: /^Trade Up$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

test.describe("updown `Go to live market`（票 07 / B8 / D5）", () => {
  test.use({ predictionMock: { events: GO_TO_LIVE_EVENTS } });

  const PAST_URL = "/en-US/prediction/markets/bitcoin-up-or-down-on-january-2-2020";

  test("🔴 历史窗出回归按钮，目标 = codec 算出的 live 窗；点了真的落在那一盘", async ({ page }) => {
    await page.goto(PAST_URL);

    const button = page.getByTestId("go-to-live");
    await expect(button).toBeVisible();
    // 目标由 Window slug codec 推导（零请求）——href 必须逐字指向 live 窗那个 slug。
    await expect(button).toHaveAttribute(
      "href",
      `/en-US/prediction/markets/${GO_TO_LIVE_LIVE_SLUG}`,
    );

    await button.click();
    await expect(page).toHaveURL(`/en-US/prediction/markets/${GO_TO_LIVE_LIVE_SLUG}`);
    // 真的换了那一盘（不是落到 "Market not found"）：live 窗盘还开着 ⇒ 侧栏是票据而非结束卡，
    // 而历史窗那页只有结束卡。这条比「区间变了」更能钉住「落在的是 live 那一盘」。
    await expect(page.getByTestId("prediction-ticket-submit")).toBeVisible();
    await expect(page.getByTestId("market-closed-card")).toHaveCount(0);
    // 到了 live 窗，按钮自己消失（US 17：只在「本页 ≠ live 窗」时出现）。
    await expect(button).toHaveCount(0);
  });

  test("回归按钮把当前 `?view=` 带过去（连着回看多盘不必反复点）", async ({ page }) => {
    await page.goto(`${PAST_URL}?view=prob`);

    await page.getByTestId("go-to-live").click();
    await expect(page).toHaveURL(`/en-US/prediction/markets/${GO_TO_LIVE_LIVE_SLUG}?view=prob`);
  });

  test("🔴 深链直接落在 live 窗 ⇒ 按钮不出现（页面也绝不自动导航）", async ({ page }) => {
    await page.goto(`/en-US/prediction/markets/${GO_TO_LIVE_LIVE_SLUG}`);

    // 页面本身渲出来了（否则这条断言等于什么都没测）。**必须是 h2**：h1 现在是 `PredictionNav`
    // 那个固定的「Prediction Markets」，它在 not-found 态也在 ⇒ 用 level 1 这条就退化成空断言（A-15）。
    await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
    await expect(page.getByTestId("go-to-live")).toHaveCount(0);
  });
});

test.describe("updown Instance strip —— 降级是一等公民（US 32/33）", () => {
  test.use({ predictionMock: { ...WITH_SIBLINGS, failSeriesWindows: true } });

  test("🔴 端点 502 → 这一行安静地不出现，图 / 盘口 / 下单全部照常", async ({ page }) => {
    await page.goto(ANCHOR_URL);

    // 整行不渲染——不是错误块、不是永远点不成功的 Retry。
    await expect(page.getByTestId("instance-strip")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);

    // 页面其余部分完整：曲线、Price to Beat、下单入口。
    await expect(page.getByTestId("underlying-price-line")).toBeAttached();
    await expect(page.getByTestId("price-to-beat")).toContainText("$65,869.35");
    await expect(page.getByRole("button", { name: /^Up / })).toBeVisible();
  });
});

test.describe("updown Instance strip —— 只在 up/down 盘出现（US 31）", () => {
  test.use({ predictionMock: WITH_SIBLINGS });

  test("binary 详情页没有这一行", async ({ page }) => {
    await page.goto("/en-US/prediction/markets/btc-hit-100k");

    await expect(page.getByTestId("instance-strip")).toHaveCount(0);
    // 页面本身是渲出来的（否则这条断言等于什么都没测）。**必须是 h2**：见上一条的同款理由（A-15）。
    await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
  });
});
