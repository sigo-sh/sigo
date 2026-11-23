/**
 * outcomeCard — Markets「Outcomes」**只读浏览**列表的卡片投影 + 派生计算（见 CONTEXT.md §Outcome 卡片投影）。
 *
 * 把 `OutcomeBrowseMarket` 投影为卡片视图模型；派生（隐含赔率）全程 BigNumber，
 * 不在 UI 裸算。纯函数、React-free，经 `.` headless 门导出（RN/web 共用）。
 */
import type BigNumber from "bignumber.js";

import {
  outcomeFeedVolume24h,
  outcomeMultiplier,
  outcomeSelectorVolume24h,
} from "../../domain/calculators/outcomeCardCalculators";
import {
  compareOutcomeChanceDescending,
  outcomeChanceSummary,
  type OutcomeChanceSummary,
} from "../../domain/calculators/outcomeChanceSummary";
import {
  outcomeHashPaletteIndex,
  outcomeRowPaletteIndex,
} from "../../domain/calculators/outcomeIconPalette";
import type { OutcomeBrowseMarket } from "../../domain/entities/OutcomeQuestion";
import type { OutcomeBinarySide } from "../../domain/value-objects/OutcomeSide";
import { outcomeNavigationTargets, type OutcomeNavigationTarget } from "./outcomeNavigation";

/**
 * 多结果卡（question）最多列出的行数。对齐官方 `/outcomes` 的 `FEED_CARD_OUTCOME_LIMIT = 3`
 * （`.slice(0, 3)`，SIGLA-970 FINDINGS §4）；其余结果只计入 footer `Outcomes (N)`。
 */
const OUTCOME_CARD_ROW_LIMIT = 3;

/** 卡片一行的方向（仅着色用）：Yes=up / No=down / 多档互斥=neutral。 */
export type OutcomeCardRowDir = "up" | "down" | "neutral";
export type OutcomeIdentityKey = `question:${number}` | `standalone:${number}`;

/**
 * 行左侧头像身份（SIGLA-1357，官方行圆点移植）：standalone 二元按 binary side 固定配色；
 * question 卡按色板序号（{@link outcomeRowPaletteIndex}）；序号判不出（排名越界）→ `none`，
 * 壳渲空心圆框不画色点。
 */
export type OutcomeCardRowDot =
  | { readonly kind: "side"; readonly binarySide: OutcomeBinarySide }
  | { readonly kind: "palette"; readonly index: number }
  | { readonly kind: "none" };

export interface OutcomeCardRow {
  /** 行标签：standalone = 协议侧名；question = slot.name（数据，原样不译）。 */
  readonly label: string;
  /** 该侧/该档隐含概率（逐侧 assetCtx.markPx，0~1）；缺该侧 mark → undefined。 */
  readonly chance: BigNumber | undefined;
  /** 隐含赔率 = 1 / chance；chance 缺失或非正 → undefined。 */
  readonly multiplier: BigNumber | undefined;
  readonly dir: OutcomeCardRowDir;
  readonly binarySide: OutcomeBinarySide;
  /** 此行实际交易的 Outcome coin。 */
  readonly coin: string;
  /** 点击 Outcomes browse 卡片行进入 `/trade/{slug}`，slug 保留所选 binary side。 */
  readonly slug: string;
  /** 行左侧头像身份，壳只做着色与格式化。 */
  readonly dot: OutcomeCardRowDot;
}

export interface OutcomeCard {
  readonly identity: OutcomeBrowseMarket["identity"];
  readonly identityKey: OutcomeIdentityKey;
  /** 赛事 / 问题名（卡片标题）。 */
  readonly title: string;
  readonly icon: OutcomeBrowseMarket["icon"];
  /** 浏览分类 key；文案由壳经 i18n 映射。 */
  readonly categoryKey: OutcomeBrowseMarket["category"];
  /** 市场级 Venue（浏览卡片 / Selector 徽标）；无 venue（协议 Recurring）缺省。 */
  readonly venue?: OutcomeBrowseMarket["venue"];
  /**
   * 结算时刻（epoch ms），仅 recurring 市场有值；透传自 {@link OutcomeBrowseMarket.settlesAt}
   * （SIGLA-1408，mobile 首页 Outcomes 横排结算倒计时消费）。非 recurring 市场缺省。
   */
  readonly settlesAt?: OutcomeBrowseMarket["settlesAt"];
  /** Recurring 结构化标的，仅 recurring 市场有值；透传自 {@link OutcomeBrowseMarket.recurring}。 */
  readonly recurring?: OutcomeBrowseMarket["recurring"];
  /** 是否 standalone 二元；question 无论结果数都为 false。 */
  readonly isBinary: boolean;
  /**
   * 是否为**标准 Yes / No** standalone 二元市场。具名对抗两侧（`ATL vs MIA`）也是 standalone，但官方
   * 列表对它显示 `--` + 行内分段，只有这一类显示单一 Yes 概率。
   */
  readonly isYesNoBinary: boolean;
  /** 活跃 slot 数（多结果卡 footer `Outcomes (N)`；可大于 `rows.length`）。 */
  readonly outcomeCount: number;
  /**
   * 全部 active named outcomes 的过去 24h quote volume，**Yes + No 两侧合计**。
   *
   * 官方 CoinSelector outcome tab 就是双边口径：实测 `NFL Preseason W3: ATL v MIA`
   * Yes 166.15 + No 85.85 = UI 逐字显示的 $252（2026-08-29）。
   *
   * 也是浏览卡 footer 展示的量（与零成交隐藏判据同源，SIGLA-2175），以及选择器 / mobile 详情口径。
   */
  readonly selectorVolume24h: BigNumber | undefined;
  /** 未平仓名义额；口径与腿集合见 `OutcomeBrowseMarket.openInterest`（含 fallback 腿）。 */
  readonly openInterest: BigNumber | undefined;
  /**
   * 组内成交量排序与 Hero 选取的用量（side 0），派生见 `outcomeFeedVolume24h`。
   * 浏览卡 footer **不展示它**——side 0 无量、side 1 有量的市场会显示成 `$0` 却未被隐藏（SIGLA-2175）。
   */
  readonly feedVolume24h: BigNumber | undefined;
  /**
   * 浏览搜索的匹配面（对齐官方 `/outcomes`，SIGLA-970 FINDINGS §4）：标题 + 市场 metadata 取值 +
   * standalone 两侧名 + 各结果名；匹配见 {@link outcomeCardMatchesQuery}。
   */
  readonly searchTerms: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<OutcomeCardRow>;
  /** 选择器行的概率摘要（二元 Yes 概率 / 前 N 项 + `+N`），派生见 `domain/calculators/outcomeChanceSummary`。 */
  readonly chanceSummary: OutcomeChanceSummary;
}

/** 收藏与浏览共用聚合身份，不依赖当前 slot/side 或卡片金融投影。 */
export function outcomeMarketIdentityKey(market: OutcomeBrowseMarket): OutcomeIdentityKey {
  return market.identity.kind === "question"
    ? `question:${market.identity.questionId}`
    : `standalone:${market.identity.outcomeId}`;
}

interface OutcomeCardRowInput {
  readonly label: string;
  readonly chance: BigNumber | undefined;
  readonly dir: OutcomeCardRowDir;
  readonly slug: string;
  readonly binarySide: OutcomeBinarySide;
  readonly coin: string;
  readonly dot: OutcomeCardRowDot;
}

function rowFromChance(input: OutcomeCardRowInput): OutcomeCardRow {
  return { ...input, multiplier: outcomeMultiplier(input.chance) };
}

/** standalone 二元 → 两侧各一行，圆点固定按 side 配色（官方 Yes/Bid·No/Ask 恒定两色，不进色板）。 */
function buildBinaryRows(market: OutcomeBrowseMarket): OutcomeCardRow[] {
  return outcomeNavigationTargets(market).map((target) =>
    rowFromChance({
      label: target.side.label,
      chance: target.chance,
      dir: target.side.binarySide === 0 ? "up" : "down",
      slug: target.slug,
      binarySide: target.side.binarySide,
      coin: target.coin,
      dot: { kind: "side", binarySide: target.side.binarySide },
    }),
  );
}

/**
 * question（含单结果）→ 各 slot 的 Yes 侧一行，按概率降序（同概率守 wire 原序、缺概率沉底，
 * `Array.prototype.sort` 稳定），取前 {@link OUTCOME_CARD_ROW_LIMIT} 行。官方对全部 question 卡
 * 都按概率排名，两结果卡同样适用（SIGLA-970 FINDINGS §4）。
 *
 * 圆点色板序号按**全量**结果计（`outcomeCount` / `positionInQuestion` / `rankByChance` 都取自排序前
 * 的完整目标列表，不受展示仅取前 {@link OUTCOME_CARD_ROW_LIMIT} 行所限）。
 */
function buildNamedOutcomeRows(market: OutcomeBrowseMarket, rowLimit: number): OutcomeCardRow[] {
  const targets = outcomeNavigationTargets(market);
  const outcomeCount = targets.length;
  return targets
    .map((target: OutcomeNavigationTarget, positionInQuestion: number) => ({
      target,
      positionInQuestion,
    }))
    .sort((a, b) => compareOutcomeChanceDescending(a.target.chance, b.target.chance))
    .map(({ target, positionInQuestion }, rankByChance) => {
      const paletteIndex = outcomeRowPaletteIndex(outcomeCount, positionInQuestion, rankByChance);
      return rowFromChance({
        label: target.slot.name,
        chance: target.chance,
        dir: "neutral",
        slug: target.slug,
        binarySide: target.side.binarySide,
        coin: target.coin,
        dot:
          paletteIndex === undefined ? { kind: "none" } : { kind: "palette", index: paletteIndex },
      });
    })
    .slice(0, rowLimit);
}

/**
 * 把 OutcomeBrowseMarket 投影为只读卡片视图模型。行映射按市场身份分流：
 * - standalone 二元 → 该 slot 的两侧各一行（Yes / No，或体育对战的队名）；
 * - question（含单结果）→ 按 yesChance 降序取前 3 行（不展开 No，不归一化）。
 *
 * 全部 slot 已结算（slots 为空）→ null，不进列表。
 */
export function projectOutcomeCard(market: OutcomeBrowseMarket): OutcomeCard | null {
  return buildOutcomeCard(market, OUTCOME_CARD_ROW_LIMIT);
}

/**
 * 详情页的卡片投影：question 列出**全部**结果（不截前 3），standalone 仍两侧各一行。
 * 独立函数而不是给 {@link projectOutcomeCard} 加可选的第二参——后者被大量当 `.map(projectOutcomeCard)`
 * 的回调用，第二个位置参数会静默吃成数组下标。
 */
export function projectOutcomeDetailCard(market: OutcomeBrowseMarket): OutcomeCard | null {
  return buildOutcomeCard(market, market.slots.length);
}

function buildOutcomeCard(market: OutcomeBrowseMarket, rowLimit: number): OutcomeCard | null {
  const slots = market.slots;
  // 无 active slot 时摘要为 null；与 slots 为空同一条件，这里只取摘要做收窄。
  const chanceSummary = outcomeChanceSummary(market);
  if (chanceSummary === null) return null;

  const isBinary = market.identity.kind === "standalone";
  const venue = market.venue;
  const identityKey = outcomeMarketIdentityKey(market);
  const rows: OutcomeCardRow[] = isBinary
    ? buildBinaryRows(market)
    : buildNamedOutcomeRows(market, rowLimit);

  return {
    identity: market.identity,
    identityKey,
    title: market.name,
    icon: market.icon,
    categoryKey: market.category,
    ...(venue === undefined ? {} : { venue }),
    ...(market.settlesAt === undefined ? {} : { settlesAt: market.settlesAt }),
    ...(market.recurring === undefined ? {} : { recurring: market.recurring }),
    isBinary,
    isYesNoBinary: chanceSummary.kind === "yesNo",
    outcomeCount: slots.length,
    selectorVolume24h: outcomeSelectorVolume24h(slots),
    openInterest: market.openInterest,
    feedVolume24h: outcomeFeedVolume24h(slots),
    searchTerms: [
      market.name,
      ...market.searchKeywords,
      ...(market.identity.kind === "standalone"
        ? slots.flatMap((slot) => slot.sides?.map((side) => side.label) ?? [])
        : []),
      ...slots.map((slot) => slot.name),
    ],
    rows,
    chanceSummary,
  };
}

/** 量相同时的构造顺序：question 在前、standalone 在后，各自按协议 id 升序（官方同序）。 */
export function compareFeedConstructionOrder(a: OutcomeCard, b: OutcomeCard): number {
  if (a.identity.kind !== b.identity.kind) return a.identity.kind === "question" ? -1 : 1;
  const idOf = (card: OutcomeCard): number =>
    card.identity.kind === "question" ? card.identity.questionId : card.identity.outcomeId;
  return idOf(a) - idOf(b);
}

/**
 * 浏览列表组内默认顺序（官方 `/outcomes` 无排序控件，客户端行为观察，SIGLA-970 FINDINGS §3）：
 * side 0 口径 24h 量降序；量相同按构造顺序（question 在前，id 升序）。
 */
export function rankOutcomeCardsByVolume(cards: ReadonlyArray<OutcomeCard>): OutcomeCard[] {
  return [...cards].sort((a, b) => {
    // 量未知（实时市场数据未到）时不按量排，退回构造顺序。
    const byVolume =
      a.feedVolume24h === undefined || b.feedVolume24h === undefined
        ? 0
        : (b.feedVolume24h.comparedTo(a.feedVolume24h) ?? 0);
    return byVolume !== 0 ? byVolume : compareFeedConstructionOrder(a, b);
  });
}

/** 搜索：trim + 不分大小写的子串匹配，命中 `searchTerms` 任一项即保留；空查询全保留。 */
export function outcomeCardMatchesQuery(card: OutcomeCard, query: string): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery === "") return true;
  return card.searchTerms.some((term) => term.toLowerCase().includes(normalizedQuery));
}

/** 市场身份键（question 或 standalone 级，收藏键同口径）；无市场 → undefined。 */
export function outcomeIdentityKeyOf(
  market: OutcomeBrowseMarket | undefined,
): OutcomeIdentityKey | undefined {
  return market === undefined ? undefined : outcomeMarketIdentityKey(market);
}

/** 无图兜底实心圆的色板序号（0~3）：种子 = 内核给的 `hash` 身份，否则退卡片聚合身份。 */
export function outcomeIconFallbackPaletteIndex(card: OutcomeCard): number {
  return outcomeHashPaletteIndex(card.icon?.kind === "hash" ? card.icon.seed : card.identityKey);
}
