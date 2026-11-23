import { expect, test } from "../fixtures/prediction";

/**
 * Hot topics 栏（ADR-0086）——**只验壳的行为**：Trending 默认态出栏 · 搜索态与分类面不出 ·
 * 点某一行落到正确的面 / 档。
 *
 * 排序 / 去重 / 归属 / 剔零 / 成员判据这些**派生判据的穷举在 domain 单测**（`hotTopics.test.ts`），本文件
 * 不重复；这里只挑一条「同名 tag ≠ 面成员」的样本走完整链路（夹具 → 真 BFF 投影 → 线格式 → 壳），因为
 * 那是最容易被顺手写成 `tags.includes(key)` 的一条，而写坏了整条链上没有别的红灯。
 *
 * 🔴 **主闸挑哪一行是判据**（D9）：挑 `Crypto` → `/prediction/crypto` 那种「label 就是 slug 的大写形态、
 * 落点就是它自己」的行，归属映射整个写错也照样绿。故主闸挑 **`LoL` → `/prediction/esports/league-of-legends`**
 * ——label 与 slug 不同名 **且** 落点在父面下，两个判据同时满足。
 */

/** 裸 `sports` tag：量最大（⇒ 头条），但**不是** `/prediction/sports` 面的成员（面规则 = 联赛 tag 并集）。 */
const BARE_SPORTS_EVENT = {
  id: "evt-bare-sports",
  slug: "some-sports-thing",
  title: "Does the bare sports tag win the rail?",
  image: null,
  icon: null,
  endDate: "2099-01-01T00:00:00Z",
  volume: 400_000_000,
  volume24hr: 40_000_000,
  liquidity: 1_000_000,
  negRisk: false,
  tags: [{ id: "t-sports", label: "Sports", slug: "sports" }],
  markets: [
    {
      id: "m-bare-sports",
      conditionId: "0xm-bare-sports",
      groupItemTitle: null,
      outcomes: JSON.stringify(["Yes", "No"]),
      clobTokenIds: JSON.stringify(["7001", "7002"]),
      outcomePrices: JSON.stringify(["0.5", "0.5"]),
      closed: false,
    },
  ],
};

/** geopolitics 面成员（父宇宙 tag），$25M。 */
const GEO_EVENT = {
  id: "evt-geo",
  slug: "geo-thing",
  title: "Geopolitical flashpoint resolves in 2026?",
  image: null,
  icon: null,
  endDate: "2099-01-01T00:00:00Z",
  volume: 250_000_000,
  volume24hr: 25_000_000,
  liquidity: 1_000_000,
  negRisk: false,
  tags: [{ id: "t-geo", label: "Geopolitics", slug: "geopolitics" }],
  markets: [
    {
      id: "m-geo",
      conditionId: "0xm-geo",
      groupItemTitle: null,
      outcomes: JSON.stringify(["Yes", "No"]),
      clobTokenIds: JSON.stringify(["7003", "7004"]),
      outcomePrices: JSON.stringify(["0.6", "0.4"]),
      closed: false,
    },
  ],
};

/**
 * esports 面的 `league-of-legends` 档成员，$15M。**主闸的样本**：label（`LoL`）与档 slug 不同名，落点
 * 又在 esports 父面下 ⇒ 归属映射写错（少一段、错一段、或退回一级分类面）在这条上必红。
 */
const LOL_EVENT = {
  id: "evt-lol",
  slug: "lol-worlds-thing",
  title: "Who wins the LoL final?",
  image: null,
  icon: null,
  endDate: "2099-01-01T00:00:00Z",
  volume: 150_000_000,
  volume24hr: 15_000_000,
  liquidity: 800_000,
  negRisk: false,
  tags: [{ id: "t-lol", label: "League of Legends", slug: "league-of-legends" }],
  markets: [
    {
      id: "m-lol",
      conditionId: "0xm-lol",
      groupItemTitle: null,
      outcomes: JSON.stringify(["Yes", "No"]),
      clobTokenIds: JSON.stringify(["7007", "7008"]),
      outcomePrices: JSON.stringify(["0.55", "0.45"]),
      closed: false,
    },
  ],
};

/** crypto 面成员（bespoke 根 tag），$5M。 */
const CRYPTO_EVENT = {
  id: "evt-crypto",
  slug: "crypto-thing",
  title: "Does BTC close above target?",
  image: null,
  icon: null,
  endDate: "2099-01-01T00:00:00Z",
  volume: 50_000_000,
  volume24hr: 5_000_000,
  liquidity: 500_000,
  negRisk: false,
  tags: [{ id: "t-crypto", label: "Crypto", slug: "crypto" }],
  markets: [
    {
      id: "m-crypto",
      conditionId: "0xm-crypto",
      groupItemTitle: null,
      outcomes: JSON.stringify(["Yes", "No"]),
      clobTokenIds: JSON.stringify(["7005", "7006"]),
      outcomePrices: JSON.stringify(["0.7", "0.3"]),
      closed: false,
    },
  ],
};

test.use({ predictionMock: { events: [BARE_SPORTS_EVENT, GEO_EVENT, LOL_EVENT, CRYPTO_EVENT] } });

test.describe("prediction Hot topics 栏", () => {
  test("Trending 默认态：栏与头条横幅同框，两种粒度同台按池内 24h 量降序", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const rail = page.getByTestId("prediction-hot-topics");
    await expect(rail).toBeVisible();
    await expect(rail).toContainText("Hot topics");
    // 徽标写 `24h`——我们真算的是 volume24hr，不写官网那个 `today`（D7）。
    await expect(rail).toContainText("24h");

    // 🔴 顺序即断言：$25M geopolitics → $15M 的 esports 父子两行 → $5M crypto（排反了红在顺序上）。
    // 父子同现是 D2 明文要的：同一个 LoL 事件既让 Esports 面上榜、也让它自己那个档上榜，各指各的页。
    const rows = rail.getByRole("link");
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("Geopolitics");
    await expect(rows.nth(0)).toContainText("$25.0M · 1 market");
    await expect(rows.nth(1)).toContainText("Esports");
    await expect(rows.nth(2)).toContainText("LoL");
    await expect(rows.nth(2)).toContainText("$15.0M · 1 market");
    await expect(rows.nth(3)).toContainText("Crypto");
    await expect(rows.nth(3)).toContainText("$5.0M · 1 market");
  });

  test("🔴 裸 `sports` tag 的事件（池内量最大）不产生 Sports 行——成员判据是面自己的规则", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction");

    const rail = page.getByTestId("prediction-hot-topics");
    await expect(rail).toBeVisible();
    // 它确实在页面上（当了头条），但榜上没有它——两件事同时成立才说明判据对。
    await expect(page.getByTestId("prediction-headline")).toContainText("bare sports tag");
    await expect(page.getByTestId("prediction-hot-topic-sports")).toHaveCount(0);
    await expect(rail).not.toContainText("$40.0M");
  });

  test("🔴 点 `LoL` 那行 → 落到 esports 面下的 league-of-legends 档（label 与 slug 不同名 + 落点在父面下）", async ({
    page,
  }) => {
    await page.goto("/en-US/prediction");

    const rows = page.getByTestId("prediction-hot-topics").getByRole("link");
    await expect(rows.nth(2)).toContainText("LoL");
    await rows.nth(2).click();

    // 归属映射写成「档 slug 自己当面」`/prediction/league-of-legends`、或退回一级分类面
    // `/prediction/esports`、或挑错父面，三种写法在这条断言上都红。
    await expect(page).toHaveURL(/\/prediction\/esports\/league-of-legends$/);
  });

  test("父行仍落一级分类面（父子两行各指各的页，不是同一个链接印两遍）", async ({ page }) => {
    await page.goto("/en-US/prediction");

    const rows = page.getByTestId("prediction-hot-topics").getByRole("link");
    await expect(rows.nth(1)).toContainText("Esports");
    await rows.nth(1).click();

    await expect(page).toHaveURL(/\/prediction\/esports$/);
  });

  test("🔴 头条横幅与栏**等高**（稿 `alignItems: stretch`）", async ({ page }) => {
    await page.goto("/en-US/prediction");

    await expect(page.getByTestId("prediction-headline")).toBeVisible();
    await expect(page.getByTestId("prediction-hot-topics")).toBeVisible();

    // 两块在**同一次 evaluate 里量**：图表异步落地会改高度，分两次 boundingBox 可能落在不同帧 ⇒ 假红。
    const measure = () =>
      page.evaluate(() => {
        const height = (id: string) =>
          document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().height ?? 0;
        return { banner: height("prediction-headline"), rail: height("prediction-hot-topics") };
      });

    // 判据是**渲染出来的高度差**，不是重述 `h-full` 那几个 class：栅格的 stretch 只拉到外层 <Link>，
    // `HeadlineBanner` 根或那层 Link 少一个 `h-full`，卡就停在自己内容高、这条即红。
    await expect
      .poll(async () => {
        const { banner, rail } = await measure();
        return banner - rail;
      })
      .toBe(0);
    expect((await measure()).banner).toBeGreaterThan(0);
  });

  test("搜索态让位、分类面不出（与头条横幅完全同条件）", async ({ page }) => {
    await page.goto("/en-US/prediction");
    await expect(page.getByTestId("prediction-hot-topics")).toBeVisible();

    await page.getByRole("searchbox").fill("btc");
    await expect(page.getByTestId("prediction-hot-topics")).toHaveCount(0);

    await page.goto("/en-US/prediction/geopolitics");
    await expect(page.getByTestId("prediction-hot-topics")).toHaveCount(0);
  });
});
