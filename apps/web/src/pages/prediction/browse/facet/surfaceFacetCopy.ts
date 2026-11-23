/**
 * surfaceFacetCopy — 纯浏览 facet 面侧栏的 i18n 文案（labels，ADR-0077 D2）。
 *
 * 与 `surfaceFacets.ts`（server-safe 数据：slug/icon）分开：那边是清单，这边吃 Lingui。逐条**字面量**
 * `t\`...\``、不动态拼——Lingui 靠静态扫描抽取（ADR-0012/0059）。slug 是不翻译的 API 常量、只作 key；label 是
 * 显示名（照官网 curated）。**品牌 / 专名保留英文原文**；**别名 label≠slug** 在此承接（`tweets-markets`→
 * `Tweet Markets` 等，slug 仍是真 gamma tag）。
 *
 * 一份**跨面共享**的 slug→label 字典：同一 gamma tag 跨面复用（`courts`/`prediction-markets` 等）时 label 一致，
 * 天然 dedup。缺 label 的 slug 兜底回 slug 本身。
 */
import { useLingui } from "@lingui/react/macro";

import { LIVE_FACET_SLUG } from "@sigla/prediction/shell";

import { SURFACE_FACET_ALL_SLUG } from "./surfaceFacets";

/** slug → 显示名（All + tech/culture/politics/finance/economics/geopolitics/iran 全档）。缺失键回落 slug 本身。 */
export function useSurfaceFacetLabels(): (slug: string) => string {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    [SURFACE_FACET_ALL_SLUG]: t`All`,
    // —— tech（品牌 / 专名保留英文原文）——
    ai: t`AI`,
    "elon-musk": t`Elon Musk`,
    "app-store": t`App Store`,
    spacex: t`SpaceX`,
    apple: t`Apple`,
    science: t`Science`,
    openai: t`OpenAI`,
    fda: t`FDA`,
    microstrategy: t`MicroStrategy`,
    "big-tech": t`Big Tech`,
    tiktok: t`TikTok`,
    "prediction-markets": t`Prediction Markets`,
    // —— culture ——
    art: t`Art`,
    music: t`Music`,
    celebrities: t`Celebrities`,
    awards: t`Awards`,
    mrbeast: t`MrBeast`,
    movies: t`Movies`,
    "taylor-swift": t`Taylor Swift`,
    "gta-vi": t`GTA VI`,
    // label≠slug 唯一处（culture）：slug 复数 `tweets-markets`，官网展示 label 单数 `Tweet Markets`。
    "tweets-markets": t`Tweet Markets`,
    youtube: t`YouTube`,
    "reality-tv": t`Reality TV`,
    aliens: t`Aliens`,
    courts: t`Courts`,
    eurovision: t`Eurovision`,
    // —— politics（人名 / 地名 / 专名保留英文；别名 label≠slug 见注）——
    trump: t`Trump`,
    "trump-daily": t`Trump Daily`,
    midterms: t`Midterms`,
    "global-elections": t`Global Elections`,
    primaries: t`Primaries`,
    congress: t`Congress`,
    "trump-cabinet": t`Trump Cabinet`,
    epstein: t`Epstein`,
    "gov-shutdown": t`Gov Shutdown`,
    "la-mayor": t`LA Mayor`,
    "uk-elections": t`UK Elections`,
    "german-elections": t`German Elections`,
    "french-elections": t`French Elections`,
    // label≠slug：slug `us-presidential-election`，官网展示 `US Election`。
    "us-presidential-election": t`US Election`,
    "mayoral-elections": t`Mayoral Elections`,
    "south-korea": t`South Korea`,
    japan: t`Japan`,
    china: t`China`,
    brazil: t`Brazil`,
    canada: t`Canada`,
    venezuela: t`Venezuela`,
    turkey: t`Turkey`,
    // —— finance ——
    daily: t`Daily`,
    weekly: t`Weekly`,
    monthly: t`Monthly`,
    stocks: t`Stocks`,
    earnings: t`Earnings`,
    // label≠slug：slug `indicies`（官方拼写错），官网展示 `Indices`。
    indicies: t`Indices`,
    commodities: t`Commodities`,
    forex: t`Forex`,
    privates: t`Privates`,
    acquisitions: t`Acquisitions`,
    // label≠slug：slug `ipo`，官网展示 `IPOs`。
    ipo: t`IPOs`,
    "fed-rates": t`Fed Rates`,
    treasuries: t`Treasuries`,
    kpis: t`KPIs`,
    // —— economics ——
    "trade-war": t`Trade War`,
    inflation: t`Inflation`,
    "macro-indicators": t`Macro Indicators`,
    gdp: t`GDP`,
    "global-rates": t`Global Rates`,
    taxes: t`Taxes`,
    consumer: t`Consumer`,
    housing: t`Housing`,
    labor: t`Labor`,
    // —— geopolitics（地名保留英文）——
    iran: t`Iran`,
    lebanon: t`Lebanon`,
    oil: t`Oil`,
    ukraine: t`Ukraine`,
    "ukraine-map": t`Ukraine Map`,
    cuba: t`Cuba`,
    "middle-east": t`Middle East`,
    gaza: t`Gaza`,
    israel: t`Israel`,
    syria: t`Syria`,
    yemen: t`Yemen`,
    sudan: t`Sudan`,
    "india-pakistan": t`India-Pakistan`,
    // —— iran（union；别名密集 label≠slug，见注；oil/lebanon 已在上）——
    // label≠slug：slug `diplomacy-ceasefire`，官网展示 `Iran Ceasefire`。
    "diplomacy-ceasefire": t`Iran Ceasefire`,
    // label≠slug：slug `trump-iran`，官网展示 `U.S. x Iran`。
    "trump-iran": t`U.S. x Iran`,
    "strait-of-hormuz": t`Strait of Hormuz`,
    "peace-deal": t`Peace Deal`,
    // label≠slug：slug `negotiations`，官网展示 `Negotiation Topics`。
    negotiations: t`Negotiation Topics`,
    "israel-x-iran": t`Israel x Iran`,
    // label≠slug：slug `iranian-leadership-regime`，官网展示 `Iran Regime`。
    "iranian-leadership-regime": t`Iran Regime`,
    nuclear: t`Nuclear`,
    // —— sports/esports（ADR-0078；Live 谓词档 + 游戏名，别名 label≠slug 密集，品牌名保留英文）——
    [LIVE_FACET_SLUG]: t`Live`,
    // label≠slug：slug `counter-strike-2`，官网侧栏展示 `CS2`。
    "counter-strike-2": t`CS2`,
    // label≠slug：slug `league-of-legends`，官网展示 `LoL`。
    "league-of-legends": t`LoL`,
    valorant: t`Valorant`,
    "dota-2": t`Dota 2`,
    // label≠slug：slug `mobile-legends-bang-bang`，官网展示 `Mobile Legends`。
    "mobile-legends-bang-bang": t`Mobile Legends`,
    overwatch: t`Overwatch`,
    "honor-of-kings": t`Honor of Kings`,
    // label≠slug：slug `rainbow-six-siege`，官网展示 `Rainbow Six`。
    "rainbow-six-siege": t`Rainbow Six`,
    "call-of-duty": t`Call of Duty`,
    // label≠slug：slug `starcraft-2`，官网展示 `StarCraft II`。
    "starcraft-2": t`StarCraft II`,
    // —— sports（联赛缩写 / 专名保留英文；`Live` 已在上）——
    "world-cup": t`World Cup`,
    mlb: t`MLB`,
    nba: t`NBA`,
    nfl: t`NFL`,
    nhl: t`NHL`,
    mls: t`MLS`,
    // label≠slug：slug `ucl`，官网侧栏展示 `UCL`（UEFA Champions League）。
    ucl: t`UCL`,
    tennis: t`Tennis`,
    cricket: t`Cricket`,
    ufc: t`UFC`,
    boxing: t`Boxing`,
    golf: t`Golf`,
    pickleball: t`Pickleball`,
    lacrosse: t`Lacrosse`,
  };
  return (slug: string) => labels[slug] ?? slug;
}
