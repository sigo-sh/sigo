import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import {
  hotTopicKey,
  PREDICTION_CATEGORY_CANDIDATES,
  PREDICTION_FACET_CANDIDATES,
  PREDICTION_HOT_TOPIC_CANDIDATES,
  projectHotTopics,
  type HotTopicCandidate,
} from "./hotTopics";

/**
 * 造一个带 tags + volume24hr 的 event。
 *
 * **每个分类用一个「只属于它」的隔离 tag** 喂事件（crypto→`crypto` · tech→`ai` · culture→`art` ·
 * sports→`mlb` · esports→`valorant` · politics/finance/geopolitics→各自父 tag · economics→`economy` ·
 * iran→`nuclear` · weather→`weather`）：`oil`/`lebanon`（iran ∩ geopolitics）、`prediction-markets`
 * （tech ∩ finance）这类共有 slug 会同时喂两个候选，用它们做隔离用例读不出是哪条规则在起作用。
 */
function ev(id: string, tags: string[], volume24hr: number): PredictionEvent {
  return new PredictionEvent({
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
    imageUrl: null,
    endDateIso: null,
    volume: volume24hr,
    volume24hr,
    liquidity: 0,
    negRisk: false,
    tags,
    markets: [
      new PredictionMarket({
        id: `${id}-m`,
        conditionId: `${id}-c`,
        groupItemTitle: null,
        isResolved: false,
        tokens: [
          new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: "0.5" }),
          new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.5" }),
        ],
      }),
    ],
  });
}

/** 榜单压成 `[落点键, 量, 件数]` 三元组（断言读起来就是「哪几行、什么顺序、印什么数」）。 */
function rows(events: readonly PredictionEvent[]): [string, string, number][] {
  return projectHotTopics(events, PREDICTION_CATEGORY_CANDIDATES).map((t) => [
    t.surface,
    t.volume24hr.toFixed(),
    t.eventCount,
  ]);
}

describe("projectHotTopics — 排序（ADR-0086 D5：全序，top 6，剔零）", () => {
  it("按池内 24h 量降序", () => {
    expect(rows([ev("a", ["ai"], 100), ev("b", ["crypto"], 300), ev("c", ["art"], 200)])).toEqual([
      ["crypto", "300", 1],
      ["culture", "200", 1],
      ["tech", "100", 1],
    ]);
  });

  it("🔴 同量 → 件数降序（并列无兜底 = 两次响应之间换位 = 视觉上无故跳动）", () => {
    // crypto 1 件 100；tech 2 件共 100 ⇒ 同量、tech 件数多 ⇒ tech 在前。
    // 🔴 这两个候选**刻意挑成**「目录序 crypto 在 tech 之前、字典序也是 crypto 在前」：拿掉件数兜底
    // 后无论落到稳定排序还是字典序兜底都会给出 crypto 在前 ⇒ 本条是件数那一档的**唯一**闸。
    expect(rows([ev("a", ["crypto"], 100), ev("b", ["ai"], 60), ev("c", ["ai"], 40)])).toEqual([
      ["tech", "100", 2],
      ["crypto", "100", 1],
    ]);
  });

  it("🔴 同量同件数 → slug 字典序（全序的最后一道兜底）", () => {
    // 三条各 1 件 × 100：字典序 crypto < culture < tech（**不是**喂进来的顺序 tech, culture, crypto）。
    expect(rows([ev("a", ["ai"], 100), ev("b", ["art"], 100), ev("c", ["crypto"], 100)])).toEqual([
      ["crypto", "100", 1],
      ["culture", "100", 1],
      ["tech", "100", 1],
    ]);
  });

  it("量为 0 的候选剔除（榜尾不是一排 $0）", () => {
    expect(rows([ev("a", ["ai"], 0), ev("b", ["crypto"], 300)])).toEqual([["crypto", "300", 1]]);
  });

  it("一个成员都没有的候选剔除（11 个分类里只有喂到事件的那些上榜）", () => {
    expect(rows([ev("a", ["crypto"], 300)])).toEqual([["crypto", "300", 1]]);
  });

  it("截断 top 6（喂满 7 个分类只出前 6）", () => {
    const fed = [
      ev("a", ["crypto"], 700),
      ev("b", ["ai"], 600),
      ev("c", ["art"], 500),
      ev("d", ["politics"], 400),
      ev("e", ["finance"], 300),
      ev("f", ["economy"], 200),
      ev("g", ["weather"], 100),
    ];
    expect(rows(fed).map((r) => r[0])).toEqual([
      "crypto",
      "tech",
      "culture",
      "politics",
      "finance",
      "economics",
    ]);
  });
});

describe("projectHotTopics — 成员判据（ADR-0086 D3：落地页自己的规则，不认裸同名 tag）", () => {
  it("🔴 裸 `sports` tag ≠ `/prediction/sports` 面成员（面规则 = 14 个联赛 tag 的并集）", () => {
    // 池内 3 件挂裸 `sports`（实测这类 tag 在真池里一挂一大片：39 件 / $24.42M），
    // 只有 1 件挂联赛 tag ⇒ 行上必须印那 1 件、$50，而不是 4 件 / $350。
    expect(
      rows([
        ev("s1", ["sports"], 100),
        ev("s2", ["sports"], 100),
        ev("s3", ["sports"], 100),
        ev("s4", ["mlb"], 50),
      ]),
    ).toEqual([["sports", "50", 1]]);
  });

  it("🔴 只挂裸 `sports` tag ⇒ 整行不出现（不是「少算几件」，是压根不是这个面的成员）", () => {
    expect(rows([ev("s1", ["sports"], 100)])).toEqual([]);
  });

  it("root-universe 面认父宇宙 tag（geopolitics 的成员 = 挂父 `geopolitics` 的事件）", () => {
    expect(rows([ev("g", ["geopolitics"], 100)])).toEqual([["geopolitics", "100", 1]]);
  });

  it("union 面认子 tag 并集里的任意一个（iran 面的 `nuclear`）", () => {
    expect(rows([ev("i", ["nuclear"], 100)])).toEqual([["iran", "100", 1]]);
  });

  it("crypto / weather 走各自 bespoke 分类学（不在 registry 里，仍要算得出）", () => {
    expect(rows([ev("c", ["crypto"], 200), ev("w", ["climate-change"], 100)])).toEqual([
      ["crypto", "200", 1],
      ["weather", "100", 1],
    ]);
  });

  it("🔴 成员判据非互斥：一个事件同时属两个面时，两行各自把它整个算进去", () => {
    // 落地页各按自己的规则收人——`/prediction/politics` 与 `/prediction/geopolitics` 都会显示它，
    // 两行的数就都该含它（行上的数 = 「点进去看到什么」，不是把池子做分区）。
    expect(rows([ev("x", ["politics", "geopolitics"], 100)])).toEqual([
      ["geopolitics", "100", 1],
      ["politics", "100", 1],
    ]);
  });

  it("空池 ⇒ 空数组（不是 null、不是占位行）", () => {
    expect(rows([])).toEqual([]);
  });
});

describe("PREDICTION_CATEGORY_CANDIDATES — 候选目录的分类级那半（ADR-0086 D2）", () => {
  it("11 个一级分类各一条，落点 kind 全是 category", () => {
    expect(PREDICTION_CATEGORY_CANDIDATES).toHaveLength(11);
    expect(PREDICTION_CATEGORY_CANDIDATES.map((c) => c.destination.surface).sort()).toEqual([
      "crypto",
      "culture",
      "economics",
      "esports",
      "finance",
      "geopolitics",
      "iran",
      "politics",
      "sports",
      "tech",
      "weather",
    ]);
    expect(PREDICTION_CATEGORY_CANDIDATES.every((c) => c.destination.kind === "category")).toBe(
      true,
    );
  });
});

/** 全量目录（分类级 + facet 档级）跑出来的榜，压成 `[落点键, 量, 件数]`。 */
function allRows(events: readonly PredictionEvent[]): [string, string, number][] {
  return projectHotTopics(events, PREDICTION_HOT_TOPIC_CANDIDATES).map((t) => [
    hotTopicKey(t),
    t.volume24hr.toFixed(),
    t.eventCount,
  ]);
}

/** facet 候选目录里某 slug 归到了哪个面（`null` = 该 slug 压根没进目录）。 */
function facetOwner(slug: string): string | null {
  const found = PREDICTION_FACET_CANDIDATES.find(
    (c) => c.destination.kind === "facet" && c.destination.facet === slug,
  );
  return found ? found.destination.surface : null;
}

describe("facet 档候选 — 成员判据（ADR-0086 D2/D3：档页自己的规则）", () => {
  it("父子同现：一个 `ai` 事件同时喂出 tech 面与 tech/ai 档两行，各指各的页", () => {
    // 两行同量同件数 ⇒ 落点键字典序兜底：`tech` < `tech/ai`。
    expect(allRows([ev("a", ["ai"], 100)])).toEqual([
      ["tech", "100", 1],
      ["tech/ai", "100", 1],
    ]);
  });

  it("🔴 root-universe 面的档必须 AND 上父宇宙 tag：只挂 `fed-rates` 不算 finance/fed-rates 的成员", () => {
    // 别的垂类里带同名子 tag 的事件（实测跨垂类污染 1.01×–2.80×）若算进来，行上的数就与点进去看到的对不上。
    expect(allRows([ev("f", ["fed-rates"], 100)])).toEqual([]);
  });

  it("root-universe 面的档：父 + 子两个 tag 都在才算成员", () => {
    expect(allRows([ev("f", ["finance", "fed-rates"], 100)])).toEqual([
      ["finance", "100", 1],
      ["finance/fed-rates", "100", 1],
    ]);
  });

  it("🔴 crypto 资产档要 AND 上 crypto 工作集：只挂 `bitcoin` 不成行", () => {
    expect(allRows([ev("b", ["bitcoin"], 100)])).toEqual([]);
    expect(allRows([ev("b", ["crypto", "bitcoin"], 100)])).toEqual([
      ["crypto", "100", 1],
      ["crypto/bitcoin", "100", 1],
    ]);
  });

  it("weather 档走 bespoke 分类学（`hurricane` tag 落 hurricanes 桶，不落 global 余项桶）", () => {
    expect(allRows([ev("w", ["weather", "hurricane"], 100)])).toEqual([
      ["weather", "100", 1],
      ["weather/hurricanes", "100", 1],
    ]);
  });

  it("`Live` 谓词档不参赛（不是 gamma tag、成员随时间变，落点也不该是排行的一行）", () => {
    expect(facetOwner("live")).toBe(null);
  });
});

describe("facet 档候选 — 多面共有 slug 的归属（ADR-0086 D4：固定迭代序取首个命中面）", () => {
  it("🔴 实测的 9 条共有 slug 逐条钉死", () => {
    // 序 = `PREDICTION_SURFACE_REGISTRY` 的 key 序（tech · culture · politics · finance · economics ·
    // geopolitics · iran · esports · sports）。🔴 刻意**不按池内量最大的面**——那会让同一 topic 的链接天天变。
    expect({
      "prediction-markets": facetOwner("prediction-markets"),
      courts: facetOwner("courts"),
      china: facetOwner("china"),
      venezuela: facetOwner("venezuela"),
      turkey: facetOwner("turkey"),
      "fed-rates": facetOwner("fed-rates"),
      treasuries: facetOwner("treasuries"),
      lebanon: facetOwner("lebanon"),
      oil: facetOwner("oil"),
    }).toEqual({
      "prediction-markets": "tech", // tech ∩ finance
      courts: "culture", // culture ∩ politics
      china: "politics", // politics ∩ geopolitics
      venezuela: "politics",
      turkey: "politics",
      "fed-rates": "finance", // finance ∩ economics
      treasuries: "finance",
      lebanon: "geopolitics", // geopolitics ∩ iran
      oil: "geopolitics",
    });
  });

  it("第 10 条：`microstrategy` 同属 tech 档与 crypto 资产档 ⇒ registry 面排在 bespoke 面之前，归 tech", () => {
    expect(facetOwner("microstrategy")).toBe("tech");
  });
});

describe("落点唯一化（ADR-0086 D4：一个 URL 一行，且那行的数按该页自己的规则算）", () => {
  it("🔴 `iran` 既是一级分类又是 geopolitics 子档 ⇒ 榜上只有一行 Iran，落点是分类页", () => {
    // ev g：`geopolitics ∩ iran`（geopolitics 面的 iran 档成员）。ev o：`oil` ∈ iran 面的并集条件。
    const rowKeys = allRows([ev("g", ["geopolitics", "iran"], 100), ev("o", ["oil"], 300)]);
    // `oil` 档本身归 geopolitics，而 ev o 没挂父 `geopolitics` tag ⇒ 不另起 `geopolitics/oil` 行。
    expect(rowKeys).toEqual([
      ["iran", "300", 1],
      ["geopolitics", "100", 1],
    ]);
    expect(rowKeys.map((r) => r[0])).not.toContain("geopolitics/iran");
  });

  it("🔴 那一行的数按 `/prediction/iran` 自己的规则算，**不含** `geopolitics ∩ iran` 那批", () => {
    // 🔴 这条守的是「落点归一，成员规则必须跟着归一」：`/prediction/iran` 是 union 面、**刻意不并父
    // `iran` tag**（registry：父只是子档之一，单查父漏近一半）⇒ 只挂 `geopolitics`+`iran` 的事件压根
    // 不是那张页的成员。若把 geopolitics 的 iran 档改写成落分类页再按量去重，$500 这条会赢下那一行，
    // 印出一个点进去看不到的数（ADR 背景五「同名 ≠ 同集」/ D3）。
    expect(allRows([ev("g", ["geopolitics", "iran"], 500), ev("o", ["oil"], 300)])).toEqual([
      ["geopolitics", "500", 1],
      ["iran", "300", 1],
    ]);
  });

  it("🔴 去重发生在截断之前：重复落点不白占名额（放到截断后，榜尾那行会被挤掉）", () => {
    // 本仓的候选目录构造上碰不出重复落点 ⇒ 这条直接对 `projectHotTopics` 的**契约**下手：喂一份带两个
    // 同落点候选的目录（量不同），断言输出仍是 6 个**互不相同**的落点。
    const catalog: readonly HotTopicCandidate[] = [
      ...PREDICTION_CATEGORY_CANDIDATES,
      // 同落点 `/prediction/iran` 的第二个来源，量更低（marker tag 与 iran 面的并集条件不相交，
      // 两个候选的成员因此互不干扰、数字读得出是谁的）。
      {
        destination: { kind: "category", surface: "iran" },
        matches: (e: PredictionEvent) => e.hasTag("second-source-marker"),
      },
    ];
    const fed = [
      ev("i1", ["oil"], 700),
      ev("i2", ["second-source-marker"], 650),
      ev("a", ["crypto"], 600),
      ev("b", ["politics"], 500),
      ev("c", ["economy"], 400),
      ev("d", ["finance"], 300),
      ev("e", ["geopolitics"], 200),
    ];
    const keys = projectHotTopics(fed, catalog).map(hotTopicKey);
    // 先截断再去重的话，出局的那条会白占一个名额 ⇒ 只剩 5 行、`geopolitics` 掉出榜。
    expect(keys).toEqual(["iran", "crypto", "politics", "economics", "finance", "geopolitics"]);
  });
});
