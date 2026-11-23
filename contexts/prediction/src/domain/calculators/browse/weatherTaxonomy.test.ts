import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { FACET_ALL } from "./facetSurface";
import { projectWeatherSurface } from "./weatherTaxonomy";

/** 造一个带 title + tags + volume24hr 的 weather event（markets 极简 Yes/No 满足 binary kind）。 */
function ev(id: string, title: string, tags: string[], volume24hr: number): PredictionEvent {
  return new PredictionEvent({
    id,
    slug: `slug-${id}`,
    title,
    imageUrl: null,
    endDateIso: null,
    volume: volume24hr,
    volume24hr,
    liquidity: 0,
    negRisk: false,
    tags: ["weather", ...tags],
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

/**
 * 迷你并集，**贴 live 差分诊断的判据**（2026-07-19 二轮）：温度/降水/疫情按 tag、灾害类按 tag ∪ 标题、火山
 * 只按标题；**桶彼此重叠、非 partition**。刻意植入四个诊断坑：
 * - `nd1` = `Natural Disaster in 2026?`：挂 `hurricane`+`earthquake` tag 但标题**无**灾害词 ⇒ 靠 tag 落
 *   Hurricanes **与** Earthquakes 两桶（初版按标题分区会漏掉它——这正是本次修复）。
 * - `vol1` = 官网 Volcanoes 那种大盘 VEI 市场：挂 `earthquake` tag + 标题含 "volcano" ⇒ 落 Volcanoes（标题）
 *   **与** Earthquakes（tag）两桶（重叠，同官网——推翻初版「去污染只落 volcanoes」）。
 * - `ves1` = 具体山头市场：**挂 `volcano` tag** 但标题无 "volcano" 词 ⇒ **不**落 volcanoes（tag 污染，火山只
 *   按标题）、落 Global（镜像官网——官网 Volcanoes 只显大盘 VEI）。
 */
const UNION = [
  ev("h1", "Highest temperature in Tokyo?", ["highest-temperature", "daily-temperature"], 300),
  ev("h2", "Highest temperature in NYC?", ["highest-temperature", "daily-temperature"], 250),
  ev("l1", "Lowest temperature in London?", ["lowest-temperature", "daily-temperature"], 200),
  ev("p1", "Will it rain in Tokyo?", ["precipitation"], 150),
  ev("eq1", "How many 7.0+ earthquakes in 2026?", ["earthquakes", "natural-disasters"], 120),
  ev("eq2", "Megaquake by July 31?", ["earthquake", "natural-disaster"], 110), // 无 "earthquake" 词，靠 "quake"
  ev("hur1", "Will any Category 5 hurricane make landfall?", ["hurricanes"], 90),
  // nd1：挂 hurricane+earthquake tag、标题无灾害词 ⇒ 靠 tag 落 hurricanes ∩ earthquakes（tag∪title 修复）。
  ev("nd1", "Natural Disaster in 2026?", ["hurricane", "earthquake", "natural-disaster"], 80),
  ev("tor1", "How many tornadoes in the US?", ["tornadoes"], 70),
  // vol1：挂 earthquake tag、标题 volcano ⇒ 落 volcanoes（标题）∩ earthquakes（tag）——重叠，同官网。
  ev("vol1", "Major volcano eruption (VEI ≥6) in 2026?", ["earthquake", "natural-disasters"], 65),
  // ves1：volcano tag 但标题无 volcano 词 ⇒ 落 Global 非 volcanoes（火山只按标题，volcano tag 污染）。
  ev("ves1", "Vesuvius eruption with 1+ VEI in 2026?", ["volcano"], 30),
  ev("pan1", "New pandemic in 2026?", ["pandemics"], 60),
  ev("g1", "Hottest year on record?", ["climate", "climate-science"], 50), // 余项
];

describe("projectWeatherSurface — 侧栏计数（tag/title 判据 + 桶重叠）", () => {
  it("温度/降水/疫情按 tag；温度父 = high∪low", () => {
    const { facets } = projectWeatherSurface(UNION);
    expect(facets[FACET_ALL]).toBe(13);
    expect(facets["temperature"]).toBe(3); // high(2)+low(1)
    expect(facets["high-temperature"]).toBe(2);
    expect(facets["low-temperature"]).toBe(1);
    expect(facets["precipitation"]).toBe(1);
    expect(facets["pandemics"]).toBe(1);
  });

  it("灾害类按 tag ∪ 标题；桶重叠（Σ 桶 > All）", () => {
    const { facets } = projectWeatherSurface(UNION);
    // earthquakes = eq1(tag/title) + eq2(quake) + nd1(earthquake tag) + vol1(earthquake tag) = 4（含交叉市场）
    expect(facets["earthquakes"]).toBe(4);
    // hurricanes = hur1(tag/title) + nd1(hurricane tag，无标题词) = 2（tag∪title 修复）
    expect(facets["hurricanes"]).toBe(2);
    expect(facets["tornadoes"]).toBe(1);
    expect(facets["volcanoes"]).toBe(1); // 仅 vol1（标题含 volcano）；ves1 的 volcano tag 被污染不算
  });

  it("tag∪title 修复：挂 tag 无标题词的市场（Natural Disaster）→ 落 hurricanes ∩ earthquakes", () => {
    const hur = projectWeatherSurface(UNION, { facet: "hurricanes" });
    const eq = projectWeatherSurface(UNION, { facet: "earthquakes" });
    expect(hur.matched.map((e) => e.id)).toContain("nd1"); // 标题无 "hurricane" 词，靠 tag
    expect(eq.matched.map((e) => e.id)).toContain("nd1"); // 同一市场也落 earthquakes（重叠，非串味）
  });

  it("桶重叠：火山大盘市场（earthquake tag + 标题 volcano）→ 落 volcanoes ∩ earthquakes（推翻旧去污染）", () => {
    const eq = projectWeatherSurface(UNION, { facet: "earthquakes" });
    const vol = projectWeatherSurface(UNION, { facet: "volcanoes" });
    expect(vol.matched.map((e) => e.id)).toEqual(["vol1"]); // 标题命中 volcanoes
    expect(eq.matched.map((e) => e.id)).toContain("vol1"); // earthquake tag 命中，同官网 Earthquakes 含它
  });

  it("火山只按标题：具体山头市场（volcano tag、标题无 volcano 词）→ 落 Global 非 volcanoes", () => {
    const vol = projectWeatherSurface(UNION, { facet: "volcanoes" });
    const global = projectWeatherSurface(UNION, { facet: "global" });
    expect(vol.matched.map((e) => e.id)).not.toContain("ves1");
    expect(global.matched.map((e) => e.id).sort()).toEqual(["g1", "ves1"]); // 余项 = climate + Vesuvius
  });

  it("Global = 余项近似（in union 且不落任何具体叶子桶）", () => {
    const { facets } = projectWeatherSurface(UNION);
    expect(facets["global"]).toBe(2); // g1 + ves1
  });
});

describe("projectWeatherSurface — facet 过滤网格", () => {
  it("选温度父 → 网格 = high∪low（volume 降序）", () => {
    const { matched, total } = projectWeatherSurface(UNION, { facet: "temperature" });
    expect(matched.map((e) => e.id)).toEqual(["h1", "h2", "l1"]);
    expect(total).toBe(3);
  });

  it("选 high-temperature → 只 high 档", () => {
    const { matched } = projectWeatherSurface(UNION, { facet: "high-temperature" });
    expect(matched.map((e) => e.id)).toEqual(["h1", "h2"]);
  });

  it("选 earthquakes → tag ∪ 标题命中（含 megaquake + 交叉的飓风/火山市场）", () => {
    const { matched } = projectWeatherSurface(UNION, { facet: "earthquakes" });
    expect(matched.map((e) => e.id).sort()).toEqual(["eq1", "eq2", "nd1", "vol1"]);
  });

  it('facet="all" 与省略等价', () => {
    const all = projectWeatherSurface(UNION, { facet: FACET_ALL });
    const omitted = projectWeatherSurface(UNION);
    expect(all.matched.map((e) => e.id)).toEqual(omitted.matched.map((e) => e.id));
  });

  it("空档（并集无该桶事件）→ 空网格，侧栏计数仍在", () => {
    // hurricanes 桶成员 = hur1(标题+tag) + nd1(hurricane tag)，两条都剔掉才空。
    const noHurricane = UNION.filter((e) => e.id !== "hur1" && e.id !== "nd1");
    const { matched, facets } = projectWeatherSurface(noHurricane, { facet: "hurricanes" });
    expect(matched).toEqual([]);
    expect(facets["hurricanes"]).toBe(0);
    expect(facets[FACET_ALL]).toBe(noHurricane.length);
  });

  it("空输入 → All=0、全档 0、网格空（不崩）", () => {
    const { matched, total, facets } = projectWeatherSurface([], { facet: "volcanoes" });
    expect(matched).toEqual([]);
    expect(total).toBe(0);
    expect(facets[FACET_ALL]).toBe(0);
    expect(facets["volcanoes"]).toBe(0);
  });
});
