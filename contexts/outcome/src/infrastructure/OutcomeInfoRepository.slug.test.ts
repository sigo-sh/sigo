import type { InfoClient } from "@nktkas/hyperliquid";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import { findOutcomeNavigationTarget } from "../application/browse/outcomeNavigation";
import type { OutcomeBrowseMarket } from "../domain/entities/OutcomeQuestion";
import outcomeMeta from "./__fixtures__/mainnet-outcomeMeta.slug-roundtrip.2026-10-04.json";
import portedSlugs from "./__fixtures__/mainnet-outcomeSlugs.slug-roundtrip.2026-10-04.json";
import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import perpCategories from "./__fixtures__/mainnet-perpCategories.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

// slug 的 dateTime 恒按 UTC 渲染，与 viewer 时区无关：故意跑在 UTC+8，标题与 slug 的时刻不同。
const { previousTimeZone } = vi.hoisted(() => {
  const previous = process.env["TZ"];
  process.env["TZ"] = "Asia/Shanghai";
  return { previousTimeZone: previous };
});
afterAll(() => {
  if (previousTimeZone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = previousTimeZone;
});

// 夹具：2026-10-04 07:00 UTC 重拉的 mainnet outcomeMeta（SIGLA-970 spike `live/`），官方 slug 往返
// 实测就跑在这一版上。期望值逐字取自 `.scratch/outcomes-hl-parity/browser/slug-roundtrip.json`
// 中 `/trade/<slug>` 原样落地（match=true）的官方原文（FINDINGS §1.3）。

function mainnetMarkets(): Promise<ReadonlyArray<OutcomeBrowseMarket>> {
  const infoClient = {
    outcomeMeta: () => Promise.resolve(outcomeMeta),
    allMids: () => Promise.resolve({}),
    spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    perpCategories: () => Promise.resolve(perpCategories),
  } as unknown as InfoClient;
  const rawInfo: RawInfoRequester = {
    request: <T>() => Promise.resolve(outcomeTemplates as T),
  };
  return new OutcomeInfoRepository(infoClient, rawInfo).getOutcomeBrowseMarkets();
}

describe("OutcomeSlug 与官方逐字一致（模板 × venue × side）", () => {
  it.each([
    [
      "sportsTournamentParticipant ← sportsTournamentWinner · out",
      "#14730",
      "out:20262027-english-premier-league-winner-arsenal-yes",
    ],
    [
      "sportsTournamentParticipant ← sportsTournamentWinner · out",
      "#14731",
      "out:20262027-english-premier-league-winner-arsenal-no",
    ],
    [
      "sportsTournamentParticipant ← sportsTournamentWinner · txyz",
      "#25500",
      "txyz:2026-mlb-championship-winner-los-angeles-dodgers-yes",
    ],
    [
      "sportsTournamentParticipant ← sportsTournamentWinner · txyz",
      "#25501",
      "txyz:2026-mlb-championship-winner-los-angeles-dodgers-no",
    ],
    [
      "companyIpoConfirmed · txyz",
      "#25970",
      "txyz:anthropic-ipo-confirmed-by-oct-31-at-1159-pm-utc-yes",
    ],
    [
      "companyIpoConfirmed · txyz",
      "#25971",
      "txyz:anthropic-ipo-confirmed-by-oct-31-at-1159-pm-utc-no",
    ],
    [
      "policyRateNoChange ← policyRateDecision · out",
      "#36000",
      "out:federal-reserves-open-market-committee-october-2026-rate-decision-no-change-yes",
    ],
    [
      "policyRateNoChange ← policyRateDecision · out",
      "#36001",
      "out:federal-reserves-open-market-committee-october-2026-rate-decision-no-change-no",
    ],
    [
      "policyRateDecrease ← policyRateDecision · out",
      "#36010",
      "out:federal-reserves-open-market-committee-october-2026-rate-decision-decrease-yes",
    ],
    [
      "policyRateDecrease ← policyRateDecision · out",
      "#36011",
      "out:federal-reserves-open-market-committee-october-2026-rate-decision-decrease-no",
    ],
    [
      "policyRateIncrease ← policyRateDecision · out",
      "#36020",
      "out:federal-reserves-open-market-committee-october-2026-rate-decision-increase-yes",
    ],
    [
      "policyRateIncrease ← policyRateDecision · out",
      "#36021",
      "out:federal-reserves-open-market-committee-october-2026-rate-decision-increase-no",
    ],
    [
      "policyRateNoChange ← policyRateDecision · txyz",
      "#48860",
      "txyz:federal-reserve-october-2026-fomc-rate-decision-no-change-yes",
    ],
    [
      "policyRateNoChange ← policyRateDecision · txyz",
      "#48861",
      "txyz:federal-reserve-october-2026-fomc-rate-decision-no-change-no",
    ],
    [
      "policyRateDecrease ← policyRateDecision · txyz",
      "#48870",
      "txyz:federal-reserve-october-2026-fomc-rate-decision-decrease-yes",
    ],
    [
      "policyRateDecrease ← policyRateDecision · txyz",
      "#48871",
      "txyz:federal-reserve-october-2026-fomc-rate-decision-decrease-no",
    ],
    [
      "policyRateIncrease ← policyRateDecision · txyz",
      "#48880",
      "txyz:federal-reserve-october-2026-fomc-rate-decision-increase-yes",
    ],
    [
      "policyRateIncrease ← policyRateDecision · txyz",
      "#48881",
      "txyz:federal-reserve-october-2026-fomc-rate-decision-increase-no",
    ],
    ["binaryPrice · skew", "#53720", "skew:btc-above-83365-on-oct-5-at-800-am-utc-yes"],
    ["binaryPrice · skew", "#53721", "skew:btc-above-83365-on-oct-5-at-800-am-utc-no"],
    [
      "sportsContestWinner · out",
      "#62080",
      "out:nfl-regular-season-washington-commanders-v-indianapolis-colts-was",
    ],
    [
      "sportsContestWinner · out",
      "#62081",
      "out:nfl-regular-season-washington-commanders-v-indianapolis-colts-ind",
    ],
    ["binaryPrice · skew", "#64830", "skew:xyzxyz100-above-29855-on-oct-5-at-800-pm-utc-yes"],
    ["binaryPrice · skew", "#64831", "skew:xyzxyz100-above-29855-on-oct-5-at-800-pm-utc-no"],
    [
      "sportsContestWinner · txyz",
      "#67230",
      "txyz:nfl-regular-season-indianapolis-colts-v-washington-commanders-colts",
    ],
    [
      "sportsContestWinner · txyz",
      "#67231",
      "txyz:nfl-regular-season-indianapolis-colts-v-washington-commanders-commanders",
    ],
    [
      "sportsContestParticipant2 ← sportsContestResult · out",
      "#68340",
      "out:uefa-nations-league-league-a-matchday-4-portugal-v-norway-portugal-yes",
    ],
    [
      "sportsContestParticipant2 ← sportsContestResult · out",
      "#68341",
      "out:uefa-nations-league-league-a-matchday-4-portugal-v-norway-portugal-no",
    ],
    [
      "sportsContestDraw2 ← sportsContestResult · out",
      "#68350",
      "out:uefa-nations-league-league-a-matchday-4-portugal-v-norway-draw-yes",
    ],
    [
      "sportsContestDraw2 ← sportsContestResult · out",
      "#68351",
      "out:uefa-nations-league-league-a-matchday-4-portugal-v-norway-draw-no",
    ],
    ["sportsSpread · txyz", "#70290", "txyz:tennessee-titans-v-baltimore-ravens-titans-115-yes"],
    ["sportsSpread · txyz", "#70291", "txyz:tennessee-titans-v-baltimore-ravens-titans-115-no"],
    ["sportsTotal · txyz", "#70320", "txyz:tennessee-titans-v-baltimore-ravens-total-465-over"],
    ["sportsTotal · txyz", "#70321", "txyz:tennessee-titans-v-baltimore-ravens-total-465-under"],
    ["priceTouch · out", "#71730", "out:btc-touches-87500-by-nov-1-at-1200-am-utc-yes"],
    ["priceTouch · out", "#71731", "out:btc-touches-87500-by-nov-1-at-1200-am-utc-no"],
    ["binaryPrice · txyz", "#73490", "txyz:hype-above-98-on-oct-30-at-800-pm-utc-yes"],
    ["binaryPrice · txyz", "#73491", "txyz:hype-above-98-on-oct-30-at-800-pm-utc-no"],
    ["binaryPrice · txyz", "#73500", "txyz:xyzspcx-above-135-on-oct-30-at-800-pm-utc-yes"],
    ["binaryPrice · txyz", "#73501", "txyz:xyzspcx-above-135-on-oct-30-at-800-pm-utc-no"],
    [
      "companyIpoFirstDayMarketCap · txyz",
      "#73600",
      "txyz:anthropic-first-day-market-cap-above-2000b-yes",
    ],
    [
      "companyIpoFirstDayMarketCap · txyz",
      "#73601",
      "txyz:anthropic-first-day-market-cap-above-2000b-no",
    ],
    ["priceTouch · out", "#79200", "out:xyzcl-touches-95-by-nov-1-at-1200-am-utc-yes"],
    ["priceTouch · out", "#79201", "out:xyzcl-touches-95-by-nov-1-at-1200-am-utc-no"],
    ["Recurring · 无 venue", "#82260", "btc-above-84888-yes-oct-05-0600"],
    ["Recurring · 无 venue", "#82261", "btc-above-84888-no-oct-05-0600"],
    [
      "Recurring Named Outcome ← Recurring · 无 venue",
      "#82320",
      "btc-price-range-oct-05-0600-below-83190-yes",
    ],
    [
      "Recurring Named Outcome ← Recurring · 无 venue",
      "#82321",
      "btc-price-range-oct-05-0600-below-83190-no",
    ],
    ["binaryPrice · out", "#82440", "out:btc-above-84996-on-oct-4-at-715-am-utc-yes"],
    ["binaryPrice · out", "#82441", "out:btc-above-84996-on-oct-4-at-715-am-utc-no"],
  ] as const)("%s · %s → %s", async (_template, coin, slug) => {
    const target = findOutcomeNavigationTarget(await mainnetMarkets(), slug);

    expect(target?.coin).toBe(coin);
    expect(target?.slug).toBe(slug);
  });

  it("夹具全部可交易 side 的 slug 与官方算法移植逐条一致，且无撞名", async () => {
    const markets = await mainnetMarkets();
    const expected = portedSlugs as Readonly<Record<string, string>>;
    const generated = markets.flatMap((market) =>
      market.slots.flatMap((slot) =>
        (slot.sideSlugs ?? []).map((slug, side) => [`#${slot.outcomeId * 10 + side}`, slug]),
      ),
    );

    expect(generated.length).toBeGreaterThan(500);
    for (const [coin, slug] of generated) expect([coin, slug]).toEqual([coin, expected[coin!]]);
    expect(new Set(generated.map(([, slug]) => slug)).size).toBe(generated.length);
  });
});

describe("OutcomeSlug 解析", () => {
  it("多档 question 的 side 1 精确还原 No coin，不折叠到 side 0", async () => {
    const markets = await mainnetMarkets();

    expect(
      findOutcomeNavigationTarget(
        markets,
        "out:federal-reserves-open-market-committee-october-2026-rate-decision-decrease-no",
      ),
    ).toMatchObject({ coin: "#36011", side: { binarySide: 1, side: "no" } });
  });

  it("大小写 / 标点变体按官方归一命中，并给出规范 slug", async () => {
    const target = findOutcomeNavigationTarget(
      await mainnetMarkets(),
      "TXYZ:Tennessee-Titans-v-Baltimore-Ravens-Titans-+11.5-No",
    );

    expect(target?.coin).toBe("#70291");
    expect(target?.slug).toBe("txyz:tennessee-titans-v-baltimore-ravens-titans-115-no");
  });

  it.each([
    ["已下架的 Recurring（父票举例）", "btc-above-84601-yes-oct-04-0600"],
    ["question 的 fallback 不可交易", "out:template-fallback-yes"],
    ["旧格式 side-aware slug 不留兼容", "june-fed-rate-change-no-change-10225-side-1"],
    ["venue 不对", "skew:btc-touches-87500-by-nov-1-at-1200-am-utc-yes"],
  ])("解析不到：%s", async (_label, slug) => {
    expect(findOutcomeNavigationTarget(await mainnetMarkets(), slug)).toBeUndefined();
  });
});
