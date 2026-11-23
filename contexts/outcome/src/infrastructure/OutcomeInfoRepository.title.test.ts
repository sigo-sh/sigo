import type { InfoClient } from "@nktkas/hyperliquid";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import type { OutcomeBrowseMarket } from "../domain/entities/OutcomeQuestion";
import officialCardTitles from "./__fixtures__/mainnet-outcomeCardTitles.2026-10-04.json";
import outcomeMeta from "./__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import perpCategories from "./__fixtures__/mainnet-perpCategories.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

// 官方标题的 dateTime 按 viewer 本地时区渲染；期望值抓自 UTC+8 的浏览器，测试固定同一时区。
// 必须在 import 被求值前生效（outcomeTimestamp 的 Intl formatter 在模块加载时定型）。
const { previousTimeZone } = vi.hoisted(() => {
  const previous = process.env["TZ"];
  process.env["TZ"] = "Asia/Shanghai";
  return { previousTimeZone: previous };
});
afterAll(() => {
  if (previousTimeZone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = previousTimeZone;
});

// 夹具：2026-10-04 mainnet `outcomeMeta` / `outcomeTemplates`（SIGLA-970 spike 录制），期望标题逐字
// 取自同一时刻官方 /outcomes 卡片 DOM（`mainnet-outcomeCardTitles`，原始证据在
// `.scratch/outcomes-hl-parity/browser/`）。SIGLA-975。

function mainnetMarkets(
  templates: Promise<unknown> = Promise.resolve(outcomeTemplates),
): Promise<ReadonlyArray<OutcomeBrowseMarket>> {
  const infoClient = {
    outcomeMeta: () => Promise.resolve(outcomeMeta),
    allMids: () => Promise.resolve({}),
    spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    perpCategories: () => Promise.resolve(perpCategories),
  } as unknown as InfoClient;
  const rawInfo: RawInfoRequester = { request: <T>() => templates as Promise<T> };
  return new OutcomeInfoRepository(infoClient, rawInfo).getOutcomeBrowseMarkets();
}

function marketOf(
  markets: ReadonlyArray<OutcomeBrowseMarket>,
  identity: OutcomeBrowseMarket["identity"],
): OutcomeBrowseMarket | undefined {
  return markets.find((market) => JSON.stringify(market.identity) === JSON.stringify(identity));
}

const standalone = (outcomeId: number) => ({ kind: "standalone", outcomeId }) as const;
const question = (questionId: number) => ({ kind: "question", questionId }) as const;

describe("OutcomeInfoRepository 模板市场标题（官方 /outcomes 逐字）", () => {
  it.each([
    ["binaryPrice · 主 dex perp", standalone(5374), "BTC above 84,524 on Oct 5 at 4:00 PM?"],
    ["binaryPrice · 主 dex perp", standalone(7748), "HYPE above 86.6 on Oct 5 at 9:35 PM?"],
    ["binaryPrice · xyz: perp", standalone(7356), "xyz:SPCX above 165 on Oct 31 at 4:00 AM?"],
    ["binaryPrice · xyz: perp", standalone(7746), "xyz:CRCL above 81.3 on Oct 5 at 9:35 PM?"],
    ["priceTouch · 主 dex perp", standalone(7173), "BTC touches 87,500 by Nov 1 at 8:00 AM"],
    ["priceTouch · 主 dex perp", standalone(7180), "HYPE touches 100 by Nov 1 at 8:00 AM"],
    ["priceTouch · xyz: perp", standalone(7920), "xyz:CL touches 95 by Nov 1 at 8:00 AM"],
    ["priceTouch · xyz: perp", standalone(7948), "xyz:CL touches 85 by Nov 1 at 8:00 AM"],
    ["sportsSpread", standalone(7045), "New England Patriots v Buffalo Bills: Patriots +6.5"],
    ["sportsSpread", standalone(7040), "Los Angeles Rams v Philadelphia Eagles: Rams -2.5"],
    ["sportsTotal", standalone(7048), "Arizona Cardinals v New York Giants: total 43.5"],
    ["sportsTotal", standalone(7052), "Jacksonville Jaguars v Cincinnati Bengals: total 51.5"],
    [
      "sportsContestWinner",
      standalone(6211),
      "NFL Regular Season: Tampa Bay Buccaneers v Green Bay Packers",
    ],
    [
      "sportsContestWinner",
      standalone(6216),
      "NFL Regular Season: Cincinnati Bengals v Jacksonville Jaguars",
    ],
    [
      "sportsContestResult",
      question(367),
      "UEFA Nations League League A, Matchday 4: Greece v Germany",
    ],
    [
      "sportsContestResult",
      question(363),
      "UEFA Nations League League A, Matchday 4: Portugal v Norway",
    ],
    ["sportsTournamentWinner", question(198), "2026/2027 English Premier League winner"],
    ["sportsTournamentWinner", question(200), "2027 USA National Football League (NFL) winner"],
    [
      "policyRateDecision",
      question(289),
      "Federal Reserve's Open Market Committee October 2026 rate decision",
    ],
    ["policyRateDecision", question(331), "Federal Reserve October 2026 FOMC rate decision"],
    ["companyIpoConfirmed", standalone(2597), "Anthropic IPO confirmed by Nov 1 at 7:59 AM"],
    ["companyIpoConfirmed", standalone(2598), "OpenAI IPO confirmed by Nov 1 at 7:59 AM"],
    [
      "companyIpoFirstDayMarketCap",
      standalone(7360),
      "Anthropic first-day market cap above $2,000B?",
    ],
    [
      "companyIpoFirstDayMarketCap",
      standalone(7362),
      "Anthropic first-day market cap above $1,500B?",
    ],
  ] as const)("%s → %s", async (_label, identity, expected) => {
    const markets = await mainnetMarkets();

    expect(marketOf(markets, identity)?.name).toBe(expected);
  });

  it.each([
    ["sportsContestWinner 两侧取队名缩写", standalone(6208), ["WAS", "IND"]],
    ["sportsTotal 两侧 Over / Under", standalone(7032), ["Over", "Under"]],
    ["sportsSpread 两侧 Yes / No", standalone(7029), ["Yes", "No"]],
  ] as const)("%s（官方行标签）", async (_label, identity, expected) => {
    const market = marketOf(await mainnetMarkets(), identity);

    expect(market?.slots[0]?.sides?.map((side) => side.label)).toEqual(expected);
  });

  it.each([
    ["sportsContestResult", question(363), ["Portugal", "Draw", "Norway"]],
    ["sportsTournamentWinner", question(198), ["Arsenal", "Manchester City", "Liverpool"]],
    ["policyRateDecision", question(289), ["No change", "Decrease", "Increase"]],
  ] as const)("%s 名下结果名取模板（官方行标签）", async (_label, identity, expected) => {
    const market = marketOf(await mainnetMarkets(), identity);

    expect(market?.slots.map((slot) => slot.name).slice(0, 3)).toEqual(expected);
  });

  it("夹具全量：官方卡片 195 张标题逐字一致，没有 template: 残留或兜底模板名", async () => {
    const markets = await mainnetMarkets();
    const mismatches = officialCardTitles.cards.flatMap((card) => {
      const identity = card.kind === "question" ? question(card.id) : standalone(card.id);
      const name = marketOf(markets, identity)?.name;
      return name === card.title ? [] : [{ ...card, sigla: name }];
    });

    expect(officialCardTitles.cards).toHaveLength(195);
    expect(mismatches).toEqual([]);
    const titles = markets.flatMap((market) => [
      market.name,
      ...market.slots.map((slot) => slot.name),
    ]);
    expect(titles.filter((title) => title.includes("template:"))).toEqual([]);
    // 兜底 = 人类化的模板 id（如 "Sports Spread"）；模板全可渲染时不该出现。
    const templateIds = outcomeTemplates.map((template) => template.id.toLowerCase());
    expect(
      titles.filter((title) => templateIds.includes(title.replace(/\s+/g, "").toLowerCase())),
    ).toEqual([]);
  });

  it("outcomeTemplates 读失败时退回人类化模板 id，不泄漏 template:", async () => {
    const markets = await mainnetMarkets(Promise.reject(new Error("outcomeTemplates unavailable")));

    expect(marketOf(markets, standalone(7029))?.name).toBe("Sports Spread");
    expect(markets.some((market) => market.name.includes("template:"))).toBe(false);
  });
});
