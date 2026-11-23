import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { LIVE_FACET_SLUG } from "../game/liveGame";
import { FACET_ALL } from "./facetSurface";
import {
  hasLiveFacet,
  isSurfaceKey,
  PREDICTION_SURFACE_REGISTRY,
  projectSurface,
  surfaceFacetDefs,
  surfaceFacetSlugs,
  surfaceRootTags,
  type SurfaceKey,
} from "./predictionSurfaceRegistry";

const NOW = new Date("2026-07-19T14:25:00Z");

/** 造一个带 tags + volume24hr 的 event（markets 极简 Yes/No 满足 binary kind）。 */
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

describe("predictionSurfaceRegistry — 形态 + key 守卫", () => {
  it("union 面（tech/culture/iran/sports/esports）shape=union，并集条件 === 侧栏档名册（ADR-0077 D1 / 0084 D8）", () => {
    for (const key of ["tech", "culture", "iran", "sports", "esports"] as const) {
      expect(PREDICTION_SURFACE_REGISTRY[key].shape).toBe("union");
      expect(surfaceRootTags(key)).toEqual(surfaceFacetSlugs(key));
    }
  });

  it("🔴 形态是判别式、不是结构巧合：union 面没有 parent、root-universe 面没有 tags（ADR-0084 D8）", () => {
    const union = PREDICTION_SURFACE_REGISTRY.tech;
    const rootUniverse = PREDICTION_SURFACE_REGISTRY.politics;
    expect(union.shape).toBe("union");
    expect(union.tags).toHaveLength(12);
    expect(rootUniverse.shape).toBe("root-universe");
    expect(rootUniverse.parent).toBe("politics");
    // 判别联合 ⇒ 「声明 union 却给了父 tag」在类型层根本表达不出来（此处只钉运行时形状）。
    expect(union).not.toHaveProperty("parent");
    expect(rootUniverse).not.toHaveProperty("tags");
  });

  it("liveFacet 只在 sports/esports（union 形态专属；root-universe 面结构上不可能有）", () => {
    expect(hasLiveFacet("sports")).toBe(true);
    expect(hasLiveFacet("esports")).toBe(true);
    for (const key of ["tech", "culture", "iran", "politics", "finance"] as SurfaceKey[]) {
      expect(hasLiveFacet(key)).toBe(false);
    }
  });

  it("tech = 官网 12 真实 gamma tag（承 ADR-0076）", () => {
    expect([...surfaceFacetSlugs("tech")]).toEqual([
      "ai",
      "elon-musk",
      "app-store",
      "spacex",
      "apple",
      "science",
      "openai",
      "fda",
      "microstrategy",
      "big-tech",
      "tiktok",
      "prediction-markets",
    ]);
  });

  it("culture = 官网 14 真实 gamma tag（承 ADR-0076）", () => {
    expect([...surfaceFacetSlugs("culture")]).toEqual([
      "art",
      "music",
      "celebrities",
      "awards",
      "mrbeast",
      "movies",
      "taylor-swift",
      "gta-vi",
      "tweets-markets",
      "youtube",
      "reality-tv",
      "aliens",
      "courts",
      "eurovision",
    ]);
  });

  it("root-universe 面（politics/finance/economics/geopolitics）并集条件 = [父] ≠ 侧栏档名册（ADR-0077 D1）", () => {
    for (const key of ["politics", "finance", "economics", "geopolitics"] as const) {
      expect(PREDICTION_SURFACE_REGISTRY[key].shape).toBe("root-universe");
      expect(surfaceRootTags(key)).toHaveLength(1);
      expect(surfaceFacetSlugs(key).length).toBeGreaterThan(1);
      expect(surfaceRootTags(key)).not.toEqual(surfaceFacetSlugs(key));
    }
  });

  it("父 tag 可 ≠ registry key：economics 面父 gamma tag = economy（ADR-0077 D4）", () => {
    expect(surfaceRootTags("economics")).toEqual(["economy"]);
    expect(surfaceRootTags("politics")).toEqual(["politics"]);
    expect(surfaceRootTags("finance")).toEqual(["finance"]);
    expect(surfaceRootTags("geopolitics")).toEqual(["geopolitics"]);
  });

  it("root-universe 别名 slug 在册（label≠slug：us-presidential-election / indicies / ipo，ADR-0077 D4）", () => {
    expect(surfaceFacetSlugs("politics")).toContain("us-presidential-election");
    expect(surfaceFacetSlugs("finance")).toContain("indicies");
    expect(surfaceFacetSlugs("finance")).toContain("ipo");
  });

  it("isSurfaceKey：注册 key 真、非法 / undefined 假（sports/esports 已降维入表 ADR-0078；crypto/weather 仍 bespoke）", () => {
    expect(isSurfaceKey("tech")).toBe(true);
    expect(isSurfaceKey("politics")).toBe(true);
    expect(isSurfaceKey("economics")).toBe(true);
    expect(isSurfaceKey("esports")).toBe(true); // ADR-0078 降维入表
    expect(isSurfaceKey("sports")).toBe(true); // ADR-0078 降维入表
    expect(isSurfaceKey("crypto")).toBe(false);
    expect(isSurfaceKey("weather")).toBe(false);
    expect(isSurfaceKey("nope")).toBe(false);
    expect(isSurfaceKey(undefined)).toBe(false);
  });
});

describe("projectSurface — root-universe：父孤儿只落 All、无 Other 桶（ADR-0077 D3）", () => {
  it("挂父 tag 但无任何 child tag 的事件 → 只计入 all，不进任何子档", () => {
    // 模拟 root-universe 工作集：父宇宙里一条只挂 `politics`、无任何 curated child tag 的孤儿。
    const events = [ev("orphan", ["politics"], 100), ev("trumpish", ["politics", "trump"], 90)];
    const { facets } = projectSurface("politics", events, undefined, NOW);
    expect(facets[FACET_ALL]).toBe(2); // 两条都在父宇宙
    expect(facets["trump"]).toBe(1); // 只有 trumpish 落 trump 桶
    // 孤儿不落任何子档：Σ子档 = 1 < All = 2（父孤儿只在 All）。
    const sumBuckets = surfaceFacetSlugs("politics").reduce((acc, t) => acc + (facets[t] ?? 0), 0);
    expect(sumBuckets).toBe(1);
    expect(facets).not.toHaveProperty("other");
    expect(facets).not.toHaveProperty("politics"); // 父 tag 不是子档键
  });
});

describe("projectSurface — 侧栏档键 + slug identity + 无余项桶", () => {
  it("侧栏档键 = all + 该面档名册，**无 global 余项桶**（ADR-0077 D3）", () => {
    for (const key of ["tech", "culture"] as SurfaceKey[]) {
      const slugs = surfaceFacetSlugs(key);
      const { facets } = projectSurface(key, [ev("a", [slugs[0]!], 10)], undefined, NOW);
      expect(Object.keys(facets).sort()).toEqual([FACET_ALL, ...slugs].sort());
      expect(facets).not.toHaveProperty("global");
      expect(facets).not.toHaveProperty("other");
    }
  });

  it("slug=tag identity：按 tag 分桶，空档诚实回 0", () => {
    const events = [ev("a", ["ai"], 30), ev("b", ["science"], 20), ev("c", ["spacex"], 10)];
    const { facets } = projectSurface("tech", events, undefined, NOW);
    expect(facets["ai"]).toBe(1);
    expect(facets["science"]).toBe(1);
    expect(facets["spacex"]).toBe(1);
    expect(facets["tiktok"]).toBe(0);
  });

  it("surfaceFacetDefs：每个档 slug 一个 byTag 桶", () => {
    const defs = surfaceFacetDefs("culture", new Date());
    expect(defs.map((d) => d.slug)).toEqual([...surfaceFacetSlugs("culture")]);
    expect(defs.find((d) => d.slug === "music")!.matches(ev("m", ["music"], 1))).toBe(true);
    expect(defs.find((d) => d.slug === "music")!.matches(ev("a", ["art"], 1))).toBe(false);
  });
});

describe("projectSurface — esports 降维 union + Live 谓词档（ADR-0078）", () => {
  /** 造一个带 live 三字段 + tags 的 esports 赛事 event。 */
  const gameEv = (id: string, tags: string[], live: boolean): PredictionEvent =>
    new PredictionEvent({
      id,
      slug: id,
      title: id,
      imageUrl: null,
      endDateIso: "2026-07-26T06:00:00Z", // 未过期
      volume: 0,
      volume24hr: 0,
      liquidity: 0,
      negRisk: false,
      tags,
      live,
      markets: [],
    });

  it("Live 谓词档置顶 + 各游戏 tag 档；Live 计数 = 正在进行的比赛数（非 tag）", () => {
    const events = [
      gameEv("a", ["counter-strike-2", "games"], true), // live CS2
      gameEv("b", ["league-of-legends", "games"], false), // 非 live LoL
      gameEv("c", ["counter-strike-2", "games"], false), // 非 live CS2
    ];
    const { facets } = projectSurface("esports", events, undefined, NOW);
    expect(facets[FACET_ALL]).toBe(3);
    expect(facets[LIVE_FACET_SLUG]).toBe(1); // 只有 a 正在进行
    expect(facets["counter-strike-2"]).toBe(2); // a + c
    expect(facets["league-of-legends"]).toBe(1); // b
    // Live 档置顶（侧栏第一档），其后是 10 游戏 tag 档。
    const defs = surfaceFacetDefs("esports", NOW);
    expect(defs[0]!.slug).toBe(LIVE_FACET_SLUG);
    expect(defs.slice(1).map((d) => d.slug)).toEqual([...surfaceFacetSlugs("esports")]);
  });

  it("过滤 Live 档 → 只当前正在进行的比赛（谓词过滤，非 tag）", () => {
    const events = [
      gameEv("a", ["counter-strike-2", "games"], true),
      gameEv("b", ["league-of-legends", "games"], false),
    ];
    const { matched } = projectSurface("esports", events, LIVE_FACET_SLUG, NOW);
    expect(matched.map((e) => e.id)).toEqual(["a"]);
  });
});

describe("projectSurface — 桶重叠非 partition（crux，ADR-0077 D3）", () => {
  it("一个 event 挂多 tag → 落多桶（Σ子档 > all = 去重工作集）", () => {
    const events = [
      ev("gpt6", ["ai", "big-tech", "openai"], 100),
      ev("weinstein", ["ai", "big-tech", "openai", "apple"], 90),
      ev("science-only", ["science"], 50),
    ];
    const { facets, total } = projectSurface("tech", events, undefined, NOW);
    expect(facets[FACET_ALL]).toBe(3);
    expect(total).toBe(3);
    expect(facets["ai"]).toBe(2);
    expect(facets["big-tech"]).toBe(2);
    expect(facets["openai"]).toBe(2);
    expect(facets["apple"]).toBe(1);
    expect(facets["science"]).toBe(1);
    const sumBuckets = surfaceFacetSlugs("tech").reduce((acc, t) => acc + (facets[t] ?? 0), 0);
    expect(sumBuckets).toBeGreaterThan(facets[FACET_ALL]!);
  });
});

describe("projectSurface — facet 过滤 + 排序", () => {
  const events = [
    ev("a", ["ai"], 300),
    ev("b", ["ai", "big-tech"], 200),
    ev("c", ["science"], 100),
  ];

  it("facet=ai → 只留 ai 桶（volume 降序）", () => {
    const { matched, total } = projectSurface("tech", events, "ai", NOW);
    expect(matched.map((e) => e.id)).toEqual(["a", "b"]);
    expect(total).toBe(2);
  });

  it("省略 facet（undefined）→ 全集（volume 降序）", () => {
    const { matched } = projectSurface("tech", events, undefined, NOW);
    expect(matched.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
});
