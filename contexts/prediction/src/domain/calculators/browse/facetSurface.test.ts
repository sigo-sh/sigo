import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { FACET_ALL, projectFacetSurface, type FacetDef } from "./facetSurface";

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

/** tag 谓词桶（脊柱最常见形态：slug === tag）。 */
const tagDef = (slug: string): FacetDef => ({ slug, matches: (e) => e.hasTag(slug) });

describe("projectFacetSurface — 计数（任意谓词桶）", () => {
  const facets: FacetDef[] = [tagDef("hot"), tagDef("cold"), tagDef("rain")];
  const events = [
    ev("a", ["hot"], 300),
    ev("b", ["hot"], 200),
    ev("c", ["cold"], 100),
    ev("d", ["rain"], 50),
  ];

  it("All = 工作集总数；每档 = 满足谓词的条数", () => {
    const { facets: counts } = projectFacetSurface(events, facets);
    expect(counts[FACET_ALL]).toBe(4);
    expect(counts["hot"]).toBe(2);
    expect(counts["cold"]).toBe(1);
    expect(counts["rain"]).toBe(1);
  });

  it("每个已知 facet slug 都有键（空档显 0，不消失）", () => {
    const { facets: counts } = projectFacetSurface([ev("a", ["hot"], 10)], facets);
    expect(counts["cold"]).toBe(0);
    expect(counts["rain"]).toBe(0);
  });
});

describe("projectFacetSurface — 过滤 + 排序", () => {
  const facets: FacetDef[] = [tagDef("hot"), tagDef("cold")];
  const events = [ev("a", ["hot"], 300), ev("b", ["hot"], 200), ev("c", ["cold"], 100)];

  it("无过滤：全集按 volume24hr 降序", () => {
    const { matched, total } = projectFacetSurface(events, facets);
    expect(matched.map((e) => e.id)).toEqual(["a", "b", "c"]);
    expect(total).toBe(3);
  });

  it("单选 facet：只留满足该桶谓词的事件", () => {
    const { matched, total } = projectFacetSurface(events, facets, "hot");
    expect(matched.map((e) => e.id)).toEqual(["a", "b"]);
    expect(total).toBe(2);
  });

  it('facet="all" 与省略等价（哨兵）', () => {
    const all = projectFacetSurface(events, facets, FACET_ALL);
    const omitted = projectFacetSurface(events, facets);
    expect(all.matched.map((e) => e.id)).toEqual(omitted.matched.map((e) => e.id));
  });

  it("空档：facet 无匹配 → 空网格，侧栏计数仍在", () => {
    const empty = [ev("x", ["hot"], 1)];
    const { matched, facets: counts } = projectFacetSurface(empty, facets, "cold");
    expect(matched).toEqual([]);
    expect(counts[FACET_ALL]).toBe(1);
  });
});

describe("projectFacetSurface — 余项桶谓词（weather Global 前置能力，票 02）", () => {
  // 余项桶 = in union 且不落任何具体桶（这里：既非 hot 也非 cold）。
  const isSpecific = (e: PredictionEvent) => e.hasTag("hot") || e.hasTag("cold");
  const facets: FacetDef[] = [
    tagDef("hot"),
    tagDef("cold"),
    { slug: "global", matches: (e) => !isSpecific(e) },
  ];
  const events = [
    ev("a", ["hot"], 100),
    ev("b", ["cold"], 90),
    ev("c", ["climate"], 80), // 落余项桶（无具体 tag）
    ev("d", ["sea-ice"], 70), // 落余项桶
  ];

  it("余项桶计数 = 不落具体桶的条数（partition：Σ子桶 = All）", () => {
    const { facets: counts } = projectFacetSurface(events, facets);
    expect(counts[FACET_ALL]).toBe(4);
    expect(counts["hot"]).toBe(1);
    expect(counts["cold"]).toBe(1);
    expect(counts["global"]).toBe(2);
    // partition 自洽：具体桶 + 余项桶 = All
    expect(counts["hot"]! + counts["cold"]! + counts["global"]!).toBe(counts[FACET_ALL]);
  });

  it("选余项桶 → 网格 = 余项事件", () => {
    const { matched } = projectFacetSurface(events, facets, "global");
    expect(matched.map((e) => e.id)).toEqual(["c", "d"]);
  });
});

describe("projectFacetSurface — 边角", () => {
  it("未定义的非-all facet → 退化 hasTag 过滤（保 crypto 旧行为）", () => {
    const events = [ev("a", ["extra"], 10), ev("b", ["other"], 5)];
    const { matched } = projectFacetSurface(events, [tagDef("hot")], "extra");
    expect(matched.map((e) => e.id)).toEqual(["a"]);
  });

  it("空输入 → All=0、全档 0、网格空（不崩）", () => {
    const { matched, total, facets: counts } = projectFacetSurface([], [tagDef("hot")], "hot");
    expect(matched).toEqual([]);
    expect(total).toBe(0);
    expect(counts[FACET_ALL]).toBe(0);
    expect(counts["hot"]).toBe(0);
  });
});
