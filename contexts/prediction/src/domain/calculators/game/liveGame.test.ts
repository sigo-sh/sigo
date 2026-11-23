import { describe, expect, it } from "vitest";

import { PredictionEvent } from "../../entities/PredictionEvent";
import { projectFacetSurface } from "../browse/facetSurface";
import { isLiveGame, LIVE_FACET_SLUG, liveFacetDef } from "./liveGame";

const NOW = new Date("2026-07-19T14:25:00Z");

/** 造一个带 live 三字段的赛事 event（其余字段最小）。 */
const gameEvent = (fields: {
  live?: boolean;
  ended?: boolean;
  startTimeIso?: string | null;
  endDateIso?: string | null;
}): PredictionEvent =>
  new PredictionEvent({
    id: "g",
    slug: "g",
    title: "A vs B",
    imageUrl: null,
    endDateIso: fields.endDateIso ?? null,
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    ...(fields.live === undefined ? {} : { live: fields.live }),
    ...(fields.ended === undefined ? {} : { ended: fields.ended }),
    ...(fields.startTimeIso === undefined ? {} : { startTimeIso: fields.startTimeIso }),
    markets: [],
  });

describe("isLiveGame — live=true 集剔僵尸/预开赛（ADR-0078 D5）", () => {
  it("真 in-progress（live & !ended & 已开赛 & 未过期）→ true", () => {
    expect(
      isLiveGame(
        gameEvent({
          live: true,
          startTimeIso: "2026-07-19T10:00:00Z", // 已开赛
          endDateIso: "2026-07-26T06:00:00Z", // 未过期
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("非 live → false", () => {
    expect(isLiveGame(gameEvent({ live: false }), NOW)).toBe(false);
  });

  it("已结束（ended=true）→ false（哪怕 live 还挂着）", () => {
    expect(
      isLiveGame(gameEvent({ live: true, ended: true, endDateIso: "2026-07-26T06:00:00Z" }), NOW),
    ).toBe(false);
  });

  it("预开赛（startTime 在未来）→ false（GIANTX 那类 live=true 但尚未开赛）", () => {
    expect(
      isLiveGame(
        gameEvent({
          live: true,
          startTimeIso: "2026-07-19T15:00:00Z", // now 之后
          endDateIso: "2026-07-26T06:00:00Z",
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it("僵尸（endDate 已过）→ false（stale MLB：live 没复位但 endDate 在过去）", () => {
    expect(
      isLiveGame(
        gameEvent({
          live: true,
          startTimeIso: "2026-06-01T00:00:00Z",
          endDateIso: "2026-06-18T00:00:00Z", // now 之前
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it("缺 startTime/endDate 但 live & !ended → 保留（无正证据否决，保守，同 crypto 哲学）", () => {
    expect(isLiveGame(gameEvent({ live: true }), NOW)).toBe(true);
  });
});

describe("liveFacetDef — predicate facet（ADR-0078 D2）", () => {
  it("slug = LIVE_FACET_SLUG，matches 即 isLiveGame(·, now)", () => {
    const def = liveFacetDef(NOW);
    expect(def.slug).toBe(LIVE_FACET_SLUG);
    expect(def.matches(gameEvent({ live: true, endDateIso: "2026-07-26T06:00:00Z" }))).toBe(true);
    expect(def.matches(gameEvent({ live: false }))).toBe(false);
  });

  it("Live 谓词档与 tag 档在同一脊柱投影里共存，计数各自正确、过滤互不干扰", () => {
    const evt = (id: string, tags: string[], live: boolean) =>
      new PredictionEvent({
        id,
        slug: id,
        title: id,
        imageUrl: null,
        endDateIso: "2026-07-26T06:00:00Z",
        volume: 0,
        volume24hr: 0,
        liquidity: 0,
        negRisk: false,
        tags,
        live,
        markets: [],
      });
    // nba 非 live / nba 且 live / nfl 且 live
    const events = [evt("a", ["nba"], false), evt("b", ["nba"], true), evt("c", ["nfl"], true)];
    const nbaDef = { slug: "nba", matches: (e: PredictionEvent) => e.hasTag("nba") };
    const proj = projectFacetSurface(events, [liveFacetDef(NOW), nbaDef]);
    // 计数：All=3；Live 谓词档=2（b,c）；nba tag 档=2（a,b）——两种档共存互不串
    expect(proj.facets).toMatchObject({ all: 3, [LIVE_FACET_SLUG]: 2, nba: 2 });
    // 过滤 Live 档 → 只 b,c（谓词过滤，非 tag）
    const live = projectFacetSurface(events, [liveFacetDef(NOW), nbaDef], LIVE_FACET_SLUG);
    expect(live.matched.map((e) => e.id).sort()).toEqual(["b", "c"]);
  });
});
