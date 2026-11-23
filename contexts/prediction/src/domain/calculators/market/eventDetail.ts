/**
 * eventDetail — event 详情页的归一化投影（ADR-0009 / ADR-0065 决策 5 + Addendum 3）。
 *
 * 把 `PredictionEvent` 投影为详情视图模型：stats 透传 + outcome 行 + headline 行（图 + 票据默认选中锚点）。
 * **一行 = 一个 market（一条二元腿），行自带 Yes/No 两侧真实 token**——行上直接可选侧（票据跟随选中侧）。
 * 分流按 `kind`：
 * - `binary` → 唯一一行（label = Yes 侧 label）。
 * - `multi`  → 每个候选一行（label = `groupItemTitle`），按 chance 降序。
 * - `unsupported` / 无可渲染 → null（页面渲空态）。
 *
 * 两侧价**都取真实 token 价**（不用 1−Yes 补数臆造 No——CONTEXT.md §不归一化 / §isYesNo）。
 * 排序 / headline 选取是派生 → 归这里，不在组件里裸算。
 */
import type BigNumber from "bignumber.js";

import type { OutcomeToken } from "../../entities/OutcomeToken";
import type { PredictionEvent, PredictionEventTeam } from "../../entities/PredictionEvent";
import type { PredictionMarket } from "../../entities/PredictionMarket";
import { commentStreamOf, type CommentStreamRef } from "../../value-objects/commentStream";
import type { CryptoCadence } from "../../value-objects/cryptoTaxonomy";
import { categoryKeyForEvent, type EventCategoryKey } from "../browse/eventCategory";
import {
  detectMoneylineShape,
  GAME_SPREAD_MARKET_TYPES,
  GAME_TOTAL_MARKET_TYPES,
  isDrawLeg,
  isRenderableSpreadMarket,
  isRenderableTotalMarket,
  selectGameOddsCandidates,
  selectMainLine,
  type GameOddsTier,
} from "../game/gameOdds";
import { buildOutcomeTokenIndex, type OutcomeTokenIndex } from "./outcomeTokenIndex";
import { projectPredictionCard, type PredictionCardView } from "./predictionCard";

/** 一行里的一侧 = 一个可下单的 outcome token。 */
export interface DetailOutcomeSide {
  /** clobTokenId（下单主键 + 图 `/prices-history` + WS 实时价 + tick 的 key）。 */
  readonly tokenId: string;
  /** 侧名：经典预测为 `"Yes"` / `"No"`。 */
  readonly label: string;
  /** 该侧真实 token 价 ∈ 0..1（= $/share，亦即隐含概率）。 */
  readonly price: BigNumber;
  /**
   * 该侧视角的**带符号**线值（PRD H4）：SPREAD **首侧 `line`、次侧 `-line`**（实测 100/100 `line < 0`
   * 且 `tokens[0]` 恒是拿负让分那一侧）、TOTAL 两侧同值；MONEYLINE 与非赛盘 → null（该侧没有线）。
   *
   * 🔴 **符号在这里算完**：取相反数是业务派生不是格式化，组件里不许再算一次（同行卡 `GameSpreadSide`）。
   */
  readonly line: BigNumber | null;
}

/**
 * 该行的**档归属 + 该档线值**（game 详情三档分组，PRD H1/H4）——壳据此拼行名「**自有档名 + 线值**」
 * （`Moneyline` / `Spread -1.5` / `Total 7.5`），与行卡表头**同一份词表**。
 *
 * 🔴 **domain 不持有档名串**：那三个词是我们自己的文案（Lingui），且行卡表头已经有一份 ⇒ 这里只出
 * 稳定 key + 数值，壳拼串。⛔ 也不抄上游 `groupItemTitle`：跨项目形态失控（网球带赛事全名、CS2 带
 * 缩写），MLB/NFL 的 moneyline 压根没有该字段。
 *
 * `null`（`DetailOutcomeRow.tier`）= **这一行自带名字**，壳照印 `label`：binary/multi 的候选，以及
 * **足球三向 ML 的三条腿**（D7 例外——同档三行，档名当行名会撞成三个 `Moneyline`）。
 */
export interface DetailOutcomeTier {
  readonly tier: GameOddsTier;
  /** 该档线值（SPREAD 恒负、TOTAL 为总分线）；MONEYLINE 无线值 → null。 */
  readonly line: BigNumber | null;
}

/** 详情页的一个 outcome 行 = 一条二元腿（market）+ 其 Yes/No 两侧。 */
export interface DetailOutcomeRow {
  /** Gamma market id（选中 identity；同一 event 内唯一）。 */
  readonly marketId: string;
  /**
   * CTF `conditionId` —— Data API `/trades` **唯一可用的过滤键**（`Last` 冷启动播种要它）。
   * 缺失 → `""`（上游 DTO 可选），调用方按「不播种」处理。
   */
  readonly conditionId: string;
  /**
   * 展示名：binary = Yes 侧 label；multi = 候选名（`groupItemTitle`）；足球三向 ML 腿 = 腿名
   * （队名 / `Draw (A vs. B)`）。
   *
   * ⚠️ **`tier` 非空的行不印这个串**（game 的三档行）——那三行的名字是壳按档名词表拼的（见
   * `DetailOutcomeTier`），这里留的是上游给的自我描述（读屏 / 图例的兜底口径，同 `label` 一贯语义）。
   */
  readonly label: string;
  /** 三档分组（game 详情）；非赛盘 / 自带名字的行 → null（见 `DetailOutcomeTier`）。 */
  readonly tier: DetailOutcomeTier | null;
  readonly yes: DetailOutcomeSide;
  readonly no: DetailOutcomeSide;
  /**
   * 该行的 market 是否 `isYesNo`（canonical side 恰为 `{yes,no}`）。ADR-0139 §10：`yes`/`no` 字段名
   * 是**结构命名**（首侧/次侧），game 三档行（moneyline 两队盘 / spread / total）两侧是队名或线值，
   * `isYesNo` 恒为 `false`——壳据此在固定色（真 Yes/No）与跟随冷暖轴（其余）之间选族，不假设
   * 「有 `.yes`/`.no` 字段就是 Yes/No 语义」。
   */
  readonly isYesNo: boolean;
  /**
   * 该行在**存活腿**中的原始位次（Gamma 顺序），用作**稳定的视觉身份**（概率图据此取线色）。
   * **不是名次、不参与排序**——同卡片侧 `MultiOutcomeRow.paletteIndex` 同理：本页接 WS 实时价 +
   * 定时重拉，概率跳动致名次交叉是必然事件，色若绑名次，候选会随行情换色。CONTEXT.md §paletteIndex。
   */
  readonly paletteIndex: number;
  /**
   * 该腿已结算（已淘汰候选：Yes 价钉死 0）。概率图据此剔除死线——见 probabilitySeries.chartRows。
   * ⚠️ **判据是 Gamma market 级 `closed` 不是 `active`**（已淘汰腿 `active` 仍为 true）。
   */
  readonly isResolved: boolean;
}

/**
 * 详情视图形态。`binary`/`multi` 直接来自 `PredictionEvent.kind`；**`game` 单列**——赛事盘两侧是队名
 * 非 Yes/No，`event.kind` 恒 `unsupported`，但它是能渲的（决胜盘一行），不该把渲得出的视图标成 unsupported。
 */
export type EventDetailKind = "binary" | "multi" | "game";

export interface EventDetailView {
  readonly eventId: string;
  readonly slug: string;
  readonly title: string;
  readonly imageUrl: string | null;
  readonly kind: EventDetailKind;
  /**
   * 一级分类 key（详情页头部徽标；ADR-0065 A-16.5）。**一个 root tag 都没命中 → `null`**，壳据此
   * 不渲徽标——不回落编造一个分类。
   */
  readonly categoryKey: EventCategoryKey | null;
  /** 累计总成交量（USDC）——对齐官网详情 "Volume" stat 语义（非 24h）。 */
  readonly volume: BigNumber;
  readonly liquidity: BigNumber;
  readonly endDateIso: string | null;
  /**
   * Discussion 块的评论流归属（ADR-0088 D2）。
   *
   * 🔴 **必须转发到投影层**：稿把 Discussion 放在**主列内部**，而两个 body 的 props 只有投影、
   * 没有 `PredictionEvent` ⇒ 只补到 entity 就等于壳拿不到（PRD R4 订正）。
   */
  readonly commentStream: CommentStreamRef;
  /** 该流的评论数（= parent 实体自己的 `commentCount`）；tab 徽章用，0 时壳整个徽章不渲。 */
  readonly commentCount: number;
  /**
   * 评论作者持仓徽章的定侧映射表（`application/holderBadges`）。
   *
   * 🔴 **与 `commentStream` 同一条判据**（PRD R4）：徽章投影要 `event` 当第二个输入，而 Discussion
   * 挂在只吃投影的 body 里 ⇒ 不转发到投影，壳就只能另开一个平行 prop（= 给 body 开后门）。
   */
  readonly outcomeTokenIndex: OutcomeTokenIndex;
  /** headline 行 = `outcomes[0]`（binary = 唯一行；multi = chance 最高的候选）：图序列 + 票据默认选中。 */
  readonly headline: DetailOutcomeRow;
  /** outcome 列表（binary = 单行；multi = 候选行按 chance 降序）。 */
  readonly outcomes: readonly DetailOutcomeRow[];
}

export function projectEventDetail(event: PredictionEvent): EventDetailView | null {
  const outcomes = event.kind === "multi" ? multiRows(event) : binaryRows(event);
  const headline = outcomes[0];
  if (!headline) return null;
  const comments = commentStreamOf(event);

  return {
    eventId: event.id,
    slug: event.slug,
    title: event.title,
    imageUrl: event.imageUrl,
    // headline 非空 ⇒ event.kind ∈ {binary, multi}：unsupported 走 binaryRows，binaryMarket 恒 null → 上面已返 null。
    kind: event.kind === "multi" ? "multi" : "binary",
    categoryKey: categoryKeyForEvent(event),
    volume: event.volume,
    liquidity: event.liquidity,
    endDateIso: event.endDateIso,
    commentStream: comments.ref,
    commentCount: comments.count,
    outcomeTokenIndex: buildOutcomeTokenIndex(event),
    headline,
    outcomes,
  };
}

/**
 * updown 详情视图（crypto `up-or-down` 盘，票 14）。两侧 label = `Up`/`Down`（非 Yes/No）→ `kind=unsupported`
 * → 通用 `projectEventDetail` 返 null（"Market not found"）。需专属投影 + 专属 body（镜像列表面 `UpDownPredictionCardView`）。
 * 标的价格图本轮 defer（Tier-2 价格 feed，findings/04）——本视图只出 %Up + 两侧价 + 窗口语义。
 */
export interface UpDownDetailView {
  readonly kind: "updown";
  readonly eventId: string;
  readonly slug: string;
  readonly title: string;
  readonly imageUrl: string | null;
  readonly endDateIso: string | null;
  /** 累计总成交量（USDC）——对齐官网详情 "Volume" stat 语义（非 24h）。 */
  readonly volume: BigNumber;
  readonly liquidity: BigNumber;
  /**
   * CTF `conditionId` —— Data API `/trades` **唯一可用的过滤键**（`Last` 冷启动播种要它）。
   * 缺失 → `""`（上游 DTO 可选），调用方按「不播种」处理。
   */
  readonly conditionId: string;
  /** Up 侧 clobTokenId（票据下单主键 + WS 实时价 key）。 */
  readonly upTokenId: string;
  /** Down 侧 clobTokenId。 */
  readonly downTokenId: string;
  /** Up 隐含概率 = Up token 价 ∈ 0..1（%Up header + 票据 Up 侧价）。 */
  readonly upChance: BigNumber;
  /** Down 隐含概率 = **真实 down token 价** ∈ 0..1（非 1−Up 补数；票据 Down 侧价）。 */
  readonly downChance: BigNumber;
  /**
   * 该腿已结算（Gamma market 级 `closed`）。
   *
   * 🔴 **别再把它丢掉**：本视图早先漏了这个字段，导致 updown 详情页无从判断「盘结束了没」，
   * 结束后仍渲下单票据。updown 的**主**判据是 `CryptoWindow`（官网同款：窗口一结束就出结果），
   * 这一条是链上裁决落地后的权威覆盖 + 代理挂掉时的兜底（见 `marketLifecycle`）。
   */
  readonly isResolved: boolean;
  /** cadence facet（5M/15M/…）；无则 null（窗口语义退化）。 */
  readonly cadence: CryptoCadence | null;
  /** coin ticker（BTC/ETH/HYPE/…，拼简洁 h1 零件，票 16）；无则 null（壳回退冗长 title）。 */
  readonly ticker: string | null;
  /**
   * Discussion 块的评论流归属（ADR-0088 D2）。updown 恒挂 **series** ⇒ **切窗评论列表不变、WS 不重订**；
   * 挂错成 event 级的失败形态是「评论区永远空且像正常空态」。
   */
  readonly commentStream: CommentStreamRef;
  /** 该流的评论数（updown = 整条系列的数；窗级那个恒 0）。 */
  readonly commentCount: number;
  /**
   * 持仓徽章定侧映射表（同 `EventDetailView.outcomeTokenIndex`）。
   *
   * ⚠️ updown 挂 series 流 ⇒ 表**只覆盖当前窗**，别的窗的持仓查不到 meta = 静默无徽章
   * （官网同款 event-scoped 作用域，ADR-0088 N2 显式接受）。
   */
  readonly outcomeTokenIndex: OutcomeTokenIndex;
}

/** 详情视图联合（含 updown 变体）——`projectDetailView` 按结构分发，壳按 `kind` 渲染。 */
export type PredictionDetailView = EventDetailView | UpDownDetailView;

/** updown 事件 → updown 详情；非单 Up/Down 盘 → null（结构判据，同 `projectUpDownCard`，不依赖 tag）。 */
export function projectUpDownDetail(event: PredictionEvent): UpDownDetailView | null {
  if (event.markets.length !== 1) return null;
  const market = event.markets[0]!;
  const up = market.upToken;
  const down = market.downToken;
  if (up === null || down === null) return null;
  const comments = commentStreamOf(event);
  return {
    kind: "updown",
    eventId: event.id,
    slug: event.slug,
    title: event.title,
    imageUrl: event.imageUrl,
    endDateIso: event.endDateIso,
    volume: event.volume,
    liquidity: event.liquidity,
    conditionId: market.conditionId,
    upTokenId: up.clobTokenId,
    downTokenId: down.clobTokenId,
    upChance: up.price,
    downChance: down.price,
    isResolved: market.isResolved,
    cadence: event.cadence,
    ticker: event.coinTicker,
    commentStream: comments.ref,
    commentCount: comments.count,
    outcomeTokenIndex: buildOutcomeTokenIndex(event),
  };
}

/**
 * game 事件 → 详情视图（ADR-0078 D3/D4 的**详情面对偶**，PRD H1 起扩成三档）。gate 与
 * `projectGameCard` 同款（挂 `games` tag + 有决胜盘）；行集 = **三档分组**
 * `Moneyline → Spreads → Totals`，每档列**该档全部候选线**、主线置顶。
 *
 * 🔴 **档内候选集与行卡逐条相同**（PRD H2）：两处共用 `selectGameOddsCandidates` + `selectMainLine`
 * + 同一份 `isRenderable*` 谓词，**前提是喂进来的 `markets` 也相同**——「白名单裁剪整档保留 / 整档丢弃
 * + 跨 event 归组并进 `markets`」。谁改裁剪粒度，谁就会让两面印出不同的主线（行卡上点的那一格在
 * 详情页里根本不在顶上）。
 *
 * ⚠️ **足球的那个前提靠两条取数路径各补一发换来**（票 13）：spread/total 住在兄弟 `-more-markets`
 * event 上，浏览面（`fetchFacetSurface`）与详情页（`fetchEventBySlug`）**各自**按 `parent_event_id`
 * 补一发并合并（共用 `joinSiblingGameMarkets`，同一个判据同一套降级）。⛔ 谁把其中一条的补发删掉 /
 * 换个判据，足球这一档就会两面不一致；闸是 `gameOddsRingClosure.integration.test.ts`（打两条真管道）。
 *
 * ⚠️ 六值白名单之外的档（`nrfi` / `first_half_*` / `exact_score` / `total_corners` …）**一律不进**
 * （PRD Out of scope：官网是另起 tab 的形态，本期不做 tab）。
 *
 * `headline` 恒 = **ML 主线行**（`outcomes[0]`）⇒ 概率图（`chartRows` 对非-multi 返 `[headline]`）与
 * 票据默认选中**零改动**；无 ML 行则整页 null（同卡片侧「没有决胜盘就不是 game」）。
 */
export function projectGameDetail(event: PredictionEvent): EventDetailView | null {
  if (!event.hasTag("games")) return null;
  const moneylines = moneylineRows(event);
  // ML 是 headline 的来源：一行都没有时**不能**让 spread 行顶上去当 headline（图与票据会挂到让分盘上）。
  if (moneylines.length === 0) return null;
  const outcomes = [
    ...moneylines,
    ...tierRows(event, "spread", GAME_SPREAD_MARKET_TYPES, isRenderableSpreadMarket, spreadRowOf),
    ...tierRows(event, "total", GAME_TOTAL_MARKET_TYPES, isRenderableTotalMarket, totalRowOf),
    // 编号按**最终行序**（PRD H9）。⚠️ 与 multi 那条「绑位次不绑名次」的取舍在这里**不同**：三档行的
    // 组内序里含主线（`competitive` 是会随行情变的），故 live 期间行序会变、槽位跟着变。可接受的理由
    // 是 game 页的图**只画 headline**（`chartRows` 对非-multi 返 `[headline]`，恒是 ML 主线行）
    // ⇒ 这里的 `paletteIndex` 不驱动任何配色，只是行的稳定 key 之外的一个位次读数。
  ].map((row, paletteIndex): DetailOutcomeRow => ({ ...row, paletteIndex }));
  const headline = outcomes[0];
  if (!headline) return null;
  const comments = commentStreamOf(event);
  return {
    eventId: event.id,
    slug: event.slug,
    title: event.title,
    imageUrl: event.imageUrl,
    kind: "game",
    categoryKey: categoryKeyForEvent(event),
    volume: event.volume,
    liquidity: event.liquidity,
    endDateIso: event.endDateIso,
    commentStream: comments.ref,
    commentCount: comments.count,
    outcomeTokenIndex: buildOutcomeTokenIndex(event),
    headline,
    outcomes,
  };
}

/** 尚未编号的行（`paletteIndex` 由 `projectGameDetail` 在拼完三档后统一编）。 */
type UnnumberedRow = Omit<DetailOutcomeRow, "paletteIndex">;

/**
 * MONEYLINE 组的行——上游**两种形态**，判据同卡片侧 `selectMoneylineSides`（按结构不按联赛白名单）：
 *
 * 1. **两队盘**：一条两侧为队名的 market → **一行**，行名走档名（`Moneyline`）。
 * 2. **三向盘**（足球）：每支一条 Yes/No 腿 → **一腿一行**，行名 = 腿名（队名 / `Draw (A vs. B)`）。
 *
 * 🔴 **这是在修存量缺陷**（PRD H7）：旧代码 `markets.find(m => m.isMoneyline)` 在足球上取到的是
 * **第一条腿**（Yes/No 腿同样满足 `isMoneyline`）⇒ 页面只印一行，**Draw 与客队被静默丢掉**且看起来
 * 完全正常。
 *
 * 单腿不算三向盘（`< 2` → 空）：`games` tag 也挂在兄弟衍生 event 上，实测「长得像 game 盘」的信号在
 * 它们身上全为真 ⇒ 单腿照旧回落通用 binary/multi 投影（同卡片侧那条 gate，别把它们误杀成不出页）。
 */
function moneylineRows(event: PredictionEvent): UnnumberedRow[] {
  // 形态判据**与卡片侧共用一份**（`detectMoneylineShape`）：两处各写一份就是让「Yes/No 腿也满足
  // isMoneyline」这个复发多次的坑下次只修好一半。
  const shape = detectMoneylineShape(event.markets);
  if (shape.kind === "none") return [];
  if (shape.kind === "two-way") {
    const twoWay = shape.market;
    // isMoneyline 已保证恰 2 token；双守卫满足 TS 的 noUncheckedIndexedAccess。
    // 保 Gamma 顺序、不假设 home/away 语义（同 projectGameCard）。
    const [teamA, teamB] = twoWay.tokens;
    if (!teamA || !teamB) return [];
    return [
      {
        marketId: twoWay.id,
        conditionId: twoWay.conditionId,
        // 上游串（`"Match Winner"` / 缺失时的队名）不上屏——屏上印的是档名，见 `DetailOutcomeTier`。
        label: twoWay.groupItemTitle ?? teamA.label,
        tier: { tier: "moneyline", line: null },
        yes: sideOf(teamA),
        no: sideOf(teamB),
        isYesNo: twoWay.isYesNo,
        isResolved: twoWay.isResolved,
      },
    ];
  }
  return orderThreeWayLegs(shape.legs, event.teams).flatMap((leg): UnnumberedRow[] => {
    // 腿名是这一行**唯一**的名字来源（档名会撞成三个 `Moneyline`）⇒ 没有腿名就渲不出这一行。
    if (leg.groupItemTitle === null) return [];
    const row = rowOf(leg, leg.groupItemTitle);
    return row ? [row] : [];
  });
}

/**
 * 三向 ML 腿的定序：**按 `teams[]` 出现序、平局腿居中**（PRD H7 照票 04 的卡片口径），对不上任何一队
 * 又不是平局的落尾。
 *
 * 🔴 **一条腿都配不上队名（含 `teams` 为空）⇒ 整体退回 Gamma 原序**：「居中」是相对两队说的，没有参照
 * 物时把 Draw 塞到 0.5 会让它**排到第一行**——而 `outcomes[0]` 就是 `headline`（图与票据的默认选中），
 * 症状是「点进一场足球，默认选中的是平局」。宁可照上游序印（上游本来就把 Draw 排在两队中间）。
 *
 * ⚠️ 与卡片侧的**配对**不同，这里只是把腿列出来 ⇒ 不需要「一条腿只配一次」的去重：两队同名（实测坏
 * 数据场 `Odisha FC vs. Odisha FC`）在这里的结局是两行并排，不是卡片那种「自己打自己」。
 */
function orderThreeWayLegs(
  legs: readonly PredictionMarket[],
  teams: readonly PredictionEventTeam[],
): readonly PredictionMarket[] {
  const teamIndexOf = (leg: PredictionMarket): number =>
    teams.findIndex((team) => team.name === leg.groupItemTitle);
  if (!legs.some((leg) => teamIndexOf(leg) >= 0)) return legs;
  const orderKey = (leg: PredictionMarket): number => {
    const teamIndex = teamIndexOf(leg);
    if (teamIndex >= 0) return teamIndex;
    // 0.5 = 夹在 `teams[0]` 与 `teams[1]` 中间（官网与上游都把 Draw 排在两队之间）。
    return isDrawLeg(leg) ? 0.5 : teams.length;
  };
  return [...legs].sort((a, b) => orderKey(a) - orderKey(b));
}

/**
 * 一档（SPREAD / TOTAL）的组行：**主线置顶、其余按 `line` 升序**（PRD H1/D2）。
 *
 * 🔴 **不按 chance 降序**（binary/multi 那套）：同档候选的价全挤在 50% 附近，chance 序等于随机抖动；
 * 线值序稳定，且用户就是照线值找行的。
 *
 * 渲不出来的候选**在选主线之前**就滤掉（`rowOf` 的入口条件即 `isRenderable`）——否则「`competitive`
 * 最高那条恰好缺线值」会让整组塌成空，而同档还躺着能印的候选（同行卡票 03 的教训）。
 */
function tierRows(
  event: PredictionEvent,
  tier: GameOddsTier,
  types: readonly string[],
  isRenderable: (market: PredictionMarket) => boolean,
  rowFor: (market: PredictionMarket, tier: GameOddsTier) => UnnumberedRow | null,
): UnnumberedRow[] {
  const candidates = selectGameOddsCandidates(event.markets, types, isRenderable);
  const main = selectMainLine(candidates);
  if (main === null) return [];
  const rest = [...candidates]
    .filter((market) => market !== main)
    .sort((a, b) => a.line?.comparedTo(b.line ?? 0) ?? 0);
  // `isRenderable` 已保证 `rowFor` 不返 null（两者是同一组条件）；`flatMap` 的空支只为满足类型。
  return [main, ...rest].flatMap((market): UnnumberedRow[] => {
    const row = rowFor(market, tier);
    return row ? [row] : [];
  });
}

/**
 * SPREAD 的一行：两侧**靠 `tokens` 的位置**分让分方向（实测 `tokens[0]` 恒是吃负 `line` 的被让分方，
 * findings/r1 §4）——本仓少有的位置契约，其余「两侧」都按 label 定位，而让分两侧都是队名、label 里
 * 没有任何能分出方向的信息。缺线值 / 不是两侧 → null（这一行印不出任何有意义的东西）。
 */
function spreadRowOf(market: PredictionMarket, tier: GameOddsTier): UnnumberedRow | null {
  const line = market.line;
  const [favorite, underdog] = market.tokens;
  // 条件与 `isRenderableSpreadMarket` **逐条相同**（含 `tokens.length === 2`）：宽一格就会让详情页
  // 收下一条卡片侧已经丢掉的候选，两面的候选集当场分叉。
  if (line === null || !isRenderableSpreadMarket(market) || !favorite || !underdog) return null;
  return {
    marketId: market.id,
    conditionId: market.conditionId,
    label: market.groupItemTitle ?? favorite.label,
    tier: { tier, line },
    yes: sideOf(favorite, line),
    no: sideOf(underdog, line.negated()),
    isYesNo: market.isYesNo,
    isResolved: market.isResolved,
  };
}

/** TOTAL 的一行：两侧**按 label 定位**（`Over`/`Under`，这一档的两侧有明确语义），两侧同线值。 */
function totalRowOf(market: PredictionMarket, tier: GameOddsTier): UnnumberedRow | null {
  const line = market.line;
  const over = market.overToken;
  const under = market.underToken;
  if (line === null || over === null || under === null) return null;
  return {
    marketId: market.id,
    conditionId: market.conditionId,
    label: market.groupItemTitle ?? over.label,
    tier: { tier, line },
    yes: sideOf(over, line),
    no: sideOf(under, line),
    isYesNo: market.isYesNo,
    isResolved: market.isResolved,
  };
}

/**
 * 卡片形态 → 详情投影的**对称表**。
 *
 * 🔴 这张表存在的唯一理由是编译期闸：**新增一个 card kind 而忘了接详情面 ⇒ 这里少一个 key，`Record`
 * 直接编译红**。这个 bug 类已复发三次（updown 详情、game 卡、game 详情），每次都是「列表面加了新形态、
 * 详情面没跟」，症状一模一样——卡片能点，点进去 "Market not found."。
 */
const DETAIL_BY_CARD_KIND: Record<
  PredictionCardView["kind"],
  (event: PredictionEvent) => PredictionDetailView | null
> = {
  binary: projectEventDetail,
  multi: projectEventDetail,
  updown: projectUpDownDetail,
  game: projectGameDetail,
};

/**
 * 详情投影分发器（票 14）：按**卡片认出的形态**分派；卡片认不出形态时再走结构兜底链。
 * 详情页据 `.kind` 分派 body——updown → `UpDownDetailBody`，其余 → `PredictionDetailBody`。
 *
 * 兜底链不能删：`projectUpDownDetail` 是**纯结构**判据，而卡片侧的 updown 分支还要 `up-or-down` tag
 * 当门 ⇒ 缺该 tag 的 updown 盘只有兜底能认出来。兜底只增覆盖面、不改既有行为。
 */
export function projectDetailView(event: PredictionEvent): PredictionDetailView | null {
  const cardKind = projectPredictionCard(event)?.kind;
  return (
    (cardKind ? DETAIL_BY_CARD_KIND[cardKind](event) : null) ??
    projectUpDownDetail(event) ??
    projectEventDetail(event)
  );
}

/** 一侧（`line` 只有 game 的 SPREAD / TOTAL 行给，见 `DetailOutcomeSide.line`）。 */
function sideOf(token: OutcomeToken, line: BigNumber | null = null): DetailOutcomeSide {
  return { tokenId: token.clobTokenId, label: token.label, price: token.price, line };
}

/** 一条腿 → 行（`paletteIndex` 由调用方在**排序前**编号）；非-Yes/No（两侧定位不到）→ null，由调用方跳过。 */
function rowOf(market: PredictionMarket, label: string): UnnumberedRow | null {
  const yesToken = market.yesToken;
  const noToken = market.noToken;
  if (!yesToken || !noToken) return null;
  return {
    marketId: market.id,
    conditionId: market.conditionId,
    label,
    // 行自带名字（候选名 / 腿名）⇒ 壳照印 `label`，不拼档名（见 `DetailOutcomeTier`）。
    tier: null,
    yes: sideOf(yesToken),
    no: sideOf(noToken),
    isYesNo: true,
    isResolved: market.isResolved,
  };
}

/** binary → 唯一一行（label = Yes 侧 label）。 */
function binaryRows(event: PredictionEvent): DetailOutcomeRow[] {
  const market = event.binaryMarket;
  const yesToken = market?.yesToken;
  if (!market || !yesToken) return [];
  const row = rowOf(market, yesToken.label);
  return row ? [{ ...row, paletteIndex: 0 }] : [];
}

/** multi → 候选行按 chance（Yes 价）降序；groupItemTitle=null 的腿守卫跳过。 */
function multiRows(event: PredictionEvent): DetailOutcomeRow[] {
  return (
    event.markets
      .flatMap((market): Omit<DetailOutcomeRow, "paletteIndex">[] => {
        if (market.groupItemTitle === null) return [];
        const row = rowOf(market, market.groupItemTitle);
        return row ? [row] : [];
      })
      // 编号在**排序前**：paletteIndex 绑存活腿的 Gamma 原始位次，跨刷新恒定（同卡片侧范式）。
      .map((row, paletteIndex): DetailOutcomeRow => ({ ...row, paletteIndex }))
      .sort((a, b) => b.yes.price.comparedTo(a.yes.price) ?? 0)
  );
}
