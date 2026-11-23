/**
 * predictionCard — Trending **只读浏览**网格的卡片投影（归一化投影，ADR-0009）。
 *
 * 先按 `marketType`、game 盘、再按 `PredictionEvent.kind` 分流为一个判别联合视图模型（**同一读模型形状按 kind 分叉，非多套代码**）：
 * - `up-or-down` 盘 → updown 卡：Up/Down 两侧价 + %Up 半环（Up/Down ≠ Yes/No，需专属分支）；
 * - `game` 盘（挂 `games` tag 的体育/电竞赛事）→ game 卡：moneyline 决胜盘两队 + 两侧价 + 队标 / 比分 / 赛程进度 / 队色 / 联赛归属（Team A vs Team B ≠ Yes/No，ADR-0078 + ADR-0089）；
 * - `binary` → 单盘卡：Yes/No 派生（chance / cents / No 镜像）；
 * - `multi`  → 多候选卡：每腿一行（`groupItemTitle` + 该腿 Yes 价），按 chance 降序、**不归一化**（各行和可 ≠ 100%，CONTEXT.md §不归一化）；
 * - `unsupported` → `null`，页面据此过滤（记 count 日志，不静默截断）。
 *
 * **up-or-down 不是 crypto 专属**：finance/politics 等面也有 Up/Down 盘（如「S&P 500 Up or Down on July 20?」）。
 * 故 updown 路由收进通用 `projectPredictionCard`——所有浏览面（crypto/weather/facet）共用同一投影，不再分
 * `projectCryptoCards` vs `projectPredictionCards` 两套（曾致通用面把 Up/Down 盘当 unsupported 静默丢弃）。
 *
 * 所有赔率派生全程 BigNumber 走 calculator，**不在 web 组件里裸算**。top-N 截断 + "+N more" 是布局决策，留给壳（见 predictionFormat）。
 */
import type BigNumber from "bignumber.js";

import { complementPrice, priceToCents } from "..";
import type { OutcomeToken } from "../../entities/OutcomeToken";
import type { PredictionEvent, PredictionEventTeam } from "../../entities/PredictionEvent";
import type { CryptoCadence } from "../../value-objects/cryptoTaxonomy";
import { resolveGameLeagueSlug } from "../browse/predictionSurfaceRegistry";
import { isFinishedGame } from "../game/finishedGame";
import {
  detectMoneylineShape,
  GAME_SPREAD_MARKET_TYPES,
  GAME_TOTAL_MARKET_TYPES,
  isDrawLeg,
  isRenderableSpreadMarket,
  isRenderableTotalMarket,
  selectGameOddsMarket,
} from "../game/gameOdds";
import { normalizeTeamRecord, parseGameNumber, parseTeamScores } from "../game/gameScoreboard";
import type { LiveGameFields } from "../game/liveGame";
import { resolveTeamAccents, type TeamAccent } from "../game/teamAccent";

export interface PredictionCardBase {
  readonly eventId: string;
  /** URL 标识（`/prediction/{slug}`）。 */
  readonly slug: string;
  readonly title: string;
  readonly imageUrl: string | null;
  /** 累计总成交量（USDC）——对齐官网卡片 "Vol." 标签语义（非 24h）。 */
  readonly volume: BigNumber;
  /** 截止时间 ISO 串；缺省 null（UI 省略而非塞假）。 */
  readonly endDateIso: string | null;
}

export interface BinaryPredictionCardView extends PredictionCardBase {
  readonly kind: "binary";
  /** Yes 侧 clobTokenId（订 WS 实时价的 key，ticket 02）。 */
  readonly yesTokenId: string;
  /** Yes 隐含概率 ∈ 0..1（半环 gauge 用；REST 快照，实时价由壳经 WS 覆盖）。 */
  readonly yesChance: BigNumber;
  /** Yes 价（美分 0..100）。 */
  readonly yesCents: BigNumber;
  /** No 价（美分 0..100 = (1 − Yes) × 100）。 */
  readonly noCents: BigNumber;
}

/** 多候选卡的一行 = 一个二元腿的候选名 + 其 Yes 价（by-label 定位，非 index）。 */
export interface MultiOutcomeRow {
  /** Gamma market `id`（行 key）。 */
  readonly marketId: string;
  /** Yes 侧 clobTokenId（订 WS 实时价的 key，ticket 02）。 */
  readonly yesTokenId: string;
  /** 候选名（`groupItemTitle`；投影前已守卫非 null）。 */
  readonly title: string;
  /** 该腿结算为 Yes 的隐含概率 ∈ 0..1（REST 快照，实时价由壳经 WS 覆盖）。 */
  readonly chance: BigNumber;
  /**
   * 该候选在**存活腿**中的原始位次（Gamma 顺序），用作**稳定的视觉身份**（壳取色板色）。
   * **不是名次、不参与排序**：本页接 WS 实时价，概率跳动致名次交叉是必然事件——
   * 色若绑名次，候选会随行情换色。CONTEXT.md §paletteIndex。
   */
  readonly paletteIndex: number;
}

export interface MultiPredictionCardView extends PredictionCardBase {
  readonly kind: "multi";
  /** 全部候选行，**按 chance 降序**；不归一化。top-N 截断由壳决定。 */
  readonly outcomes: readonly MultiOutcomeRow[];
}

export type PredictionCardView =
  | BinaryPredictionCardView
  | MultiPredictionCardView
  | UpDownPredictionCardView
  | GamePredictionCardView;

/**
 * 头条（featured）卡的**非-updown 子集**：Trending 头条位是带图表的 featured 大卡，updown 盘无 featured
 * 图表变体（滚动窗口无有意义历史曲线）⇒ 头条只从 binary/multi 里挑，updown 事件走网格 updown 卡。
 */
export type HeadlineCardView = BinaryPredictionCardView | MultiPredictionCardView;

/**
 * updown 卡视图（crypto `up-or-down` 盘，票 07）。两侧 label = `Up`/`Down`（非 Yes/No，故 Phase-1
 * 落 unsupported，需专属投影 + 卡渲染）。`upChance` = Up 隐含概率（半环 gauge）；Up/Down 价 = 两侧
 * cents；`cadence` 供卡上窗口/倒计时语义（倒计时本身喂真实 `endDateIso`，见壳 UpDownCard）。
 */
export interface UpDownPredictionCardView extends PredictionCardBase {
  readonly kind: "updown";
  /** Up 侧 clobTokenId（WS 实时价 key）。 */
  readonly upTokenId: string;
  /** Up 隐含概率 ∈ 0..1（%Up 半环）。 */
  readonly upChance: BigNumber;
  /** Up 价（美分 0..100）。 */
  readonly upCents: BigNumber;
  /** Down 价（美分 0..100）。 */
  readonly downCents: BigNumber;
  /** cadence facet（5M/15M/1H/…）；无则 null（倒计时退化不显示窗口标）。 */
  readonly cadence: CryptoCadence | null;
  /** coin ticker（BTC/ETH/HYPE/…，拼简洁标题零件，票 16）；无则 null（壳回退冗长 title）。 */
  readonly ticker: string | null;
}

/** game 卡的一侧 = 一支队伍 + 其 moneyline 隐含概率/价 + 该队资料（队标 / 比分）。 */
export interface GameOutcome {
  /**
   * 该侧展示名 = 队伍 `alias ?? name`（网球 `"E. Svitolina"`，电竞 `alias` 恒 null 故落回队名
   * `"Liquid"`），队伍资料对不上时退回 `OutcomeToken.label`。原样不译。**不是** gamma
   * `abbreviation`——理由见 `GammaTeamDto`。
   */
  readonly title: string;
  /** 该侧 clobTokenId（订 WS 实时价的 key）。 */
  readonly tokenId: string;
  /** 该队获胜的隐含概率 ∈ 0..1（REST 快照）。 */
  readonly chance: BigNumber;
  /** 该侧价（美分 0..100）。 */
  readonly cents: BigNumber;
  /** 队标 URL；缺失 / 队伍资料对不上 → null（壳出中性占位盘，PRD D7）。 */
  readonly logoUrl: string | null;
  /**
   * 该侧按钮的队品牌色（遮罩底色 + 两个主题各自钳过明度的字色）；队色缺失 / 对不上 → null（该侧中性），
   * **两队色太接近 → 两侧一起 null**（撞色时上色 100% 失效，见 `resolveTeamAccents`）。
   */
  readonly accent: TeamAccent | null;
  /**
   * 该队当前比分（白名单解出的原样数字串）；未命中形态 / 对不上 / 无比分 → null。**两侧同生共死**
   * （一侧解不出则两侧都是 null，见 `pairScores`）。
   *
   * **与 live 无关**——「只在进行中才印」那一层判据要 `now`，留给壳（见 `LiveGameFields` 说明）。
   */
  readonly score: string | null;
  /**
   * 该队战绩（NFL `"8-9-0"` / MLB `"61-53"`）；**全零占位 `"0-0"` / `"0-0-0"` 视同没有**（→ null，
   * 见 `normalizeTeamRecord`）、队伍对不上 / 上游没给 → null。行式赛事卡在队名后印它，方卡不印。
   *
   * 🔴 **两侧各判各的**（不同 `pairScores` 那条「同生共死」）：战绩是每队独立的静态属性，一侧缺失
   * 不会让另一侧的数字被误读——而比分半列会让两行错位。
   */
  readonly record: string | null;
}

/**
 * SPREAD 列的一侧（让分格，PRD B2/D8）：**队短名 + 本侧视角的带符号线值** + 该侧价。
 *
 * 「印队短名 + 带符号线值」是 PRD C3 换线策略的配套：live 期间主线会换侧（`HOU -1.5` ↔ `TOR +1.5`），
 * 标签必须**自明**——只印数字的话，换侧的瞬间用户根本看不出赌的是哪一支队。
 */
export interface GameSpreadSide {
  /** 该侧 clobTokenId（一行 6 个 token 里的一个）。 */
  readonly tokenId: string;
  /** 该侧队短名（`alias ?? 盘口 label`，同 moneyline 那两格的回落链）。 */
  readonly title: string;
  /**
   * 该侧视角的让分值（**带符号**：被让分方为负）。上游 `market.line` 恒从被让分方视角写（实测 365/365
   * 为负），另一侧取其相反数。
   */
  readonly line: BigNumber;
  readonly chance: BigNumber;
  readonly cents: BigNumber;
}

/**
 * 三向盘的**平局侧**（足球，票 04）——`Draw` 不是一支队伍：没有队标、没有队色、没有比分、没有战绩。
 *
 * 🔴 **刻意不复用 `GameOutcome`**：那些字段对平局全无意义，摊平进来只能逐个填 `null`，读的人分不清
 * 「这一档没有」与「这一档不适用」。展示名也不在这里——`Draw` 是**要翻译的文案**，域层不持有 UI 串
 * （壳印 `<Trans>Draw</Trans>`，同 `Over`/`Under` 那两格的既有分工）。
 */
export interface GameDrawOutcome {
  /** 平局侧 clobTokenId（订 WS 实时价的 key）。 */
  readonly tokenId: string;
  /** 打平的隐含概率 ∈ 0..1（REST 快照）。 */
  readonly chance: BigNumber;
  /** 该侧价（美分 0..100）。 */
  readonly cents: BigNumber;
}

/** TOTAL 列的一侧（大小分格）：`Over`/`Under` + 总分线（两侧同值）+ 该侧价。 */
export interface GameTotalSide {
  readonly tokenId: string;
  /** 大小方向——**按盘口 label 定位得来，不是数组下标**（见 `PredictionMarket.overToken`）。 */
  readonly side: "over" | "under";
  /** 总分线（`totals` 的 `9.5`、网球 `tennis_match_totals` 的全场总局数 `21.5`）。 */
  readonly line: BigNumber;
  readonly chance: BigNumber;
  readonly cents: BigNumber;
}

/**
 * game 卡视图（sports/esports moneyline 决胜盘，ADR-0078 D3）。两侧 = 两支队伍（非 Yes/No、非 Up/Down，
 * 故 `PredictionEvent.kind` 归 `unsupported`，需专属投影）。`outcomes` 保 Gamma 顺序（恰两队）——**只投影
 * `moneyline` 决胜盘**，多-market 赛事的分局/让分/大小盘一律不取（ADR-0078 D4）。
 *
 * ⚠️ D4 的 defer 清单已被 **ADR-0089 部分 supersede**：队标 / 比分 / BOx 赛程进度**本卡已印**（照官方紧凑档
 * 重做），仍 defer 的是比赛时钟 / 每队 map W/L 点阵 / spread / total——「只投影 moneyline」那条落点未动。
 *
 * 另**原样带上 `LiveGameFields` 四分量之三**（`endDateIso` 已在 base）：卡 footer 要在「进行中印 live 标记 /
 * 否则印开赛时间」之间选一条，而那个判据就是 domain 既有的 `isLiveGame` ⇒ 卡直接喂给它，**不新造第二套
 * live 定义**。这三个是**纯搬运不是派生**（`now` 是渲染时刻的输入，投影里没有时钟）。
 */
export interface GamePredictionCardView extends PredictionCardBase, LiveGameFields {
  readonly kind: "game";
  readonly outcomes: readonly [GameOutcome, GameOutcome];
  /**
   * 三向盘的平局侧（足球，票 04）；两向盘 / 上游没挂平局腿 → null（壳据此渲两格还是三格）。
   *
   * 🔴 **独立字段、⛔ 不并进 `outcomes`**：`outcomes` 是**恰两队的 tuple**，比分靠「第 n 侧属
   * `teams[n]`」对位（见 `TeamMatch.index`）——Draw 一旦混进同一个数组，那条不变量当场失效，
   * 症状是比分印到平局那一格上。
   */
  readonly draw: GameDrawOutcome | null;
  /**
   * SPREAD 列两侧（票 03）；**该项目没这一档 / 整档缺线值 → null**，壳那一列每行独立印 `—`、
   * 且不是链接（PRD D4）。哪个 `sportsMarketType` 填进来由 domain 的映射表决定，**不在组件里判**
   * （`selectGameOddsMarket` + `GAME_SPREAD_MARKET_TYPES`）。
   */
  readonly spread: readonly [GameSpreadSide, GameSpreadSide] | null;
  /** TOTAL 列两侧（同 `spread` 的缺档语义）。 */
  readonly total: readonly [GameTotalSide, GameTotalSide] | null;
  /**
   * footer 的赛程进度序号（`GAME {n}`）——`period` 是 `n/m` 形态时才有，其余（`"Top 1st"` / `"S3"`）
   * 为 null，壳回落到通用 live 标记。**同 `score`：出不出场那半条判据（live）在壳**。
   */
  readonly gameNumber: number | null;
  /**
   * 这场是否**已完赛**（`isFinishedGame`：`ended === true || 全部 moneyline 腿 closed`，票 09）——壳的行式
   * 赛事区据此 `filter`。
   *
   * 🔴 **与原样搬运的 `ended` 不是一回事**：`ended` 是 event 层那个字段本身（传统体育多数场根本没这个
   * 键、且 `ended=true` 也可能是「已取消但仍在收单」），本字段是**两条判据合起来的派生**。派生落这里而
   * 不是让壳去 `markets.every(...)`：组件里没有 market（卡上只剩投影出来的六个格），也不该有。
   *
   * ⚠️ **不做「进行中」的反义**——`isLiveGame` 那条另有时间窗，两者可以同时为 false（赛前）。
   */
  readonly finished: boolean;
  /**
   * footer 那格「联赛 / 项目」的归属 slug（`dota-2` / `mlb`；PRD D13）——**不是显示名**：显示名走壳里
   * 已有的 curated tag 字典（缺文案就不印），域层拿不到也不该拿 Lingui。名册与定序见
   * `resolveGameLeagueSlug`；一个都不命中 → null。
   */
  readonly leagueSlug: string | null;
}

/** updown 事件 → updown 卡；非单 Up/Down 盘 → null（回退调用方）。 */
function projectUpDownCard(event: PredictionEvent): UpDownPredictionCardView | null {
  if (event.markets.length !== 1) return null;
  const market = event.markets[0]!;
  const up = market.upToken;
  const down = market.downToken;
  if (up === null || down === null) return null;
  return {
    kind: "updown",
    ...baseFields(event),
    upTokenId: up.clobTokenId,
    upChance: up.price,
    upCents: priceToCents(up.price),
    downCents: priceToCents(down.price),
    cadence: event.cadence,
    ticker: event.coinTicker,
  };
}

/**
 * 盘口一侧 ↔ 队伍资料的对齐结果。靠**队名字符串**（PRD D7：`teams[].name` 与 moneyline outcome 实测逐字
 * 相同，这是字符串匹配不是 id 关联）。对不上 ⇒ `team` 为 null、`index` 为 -1，各项独立降级。
 *
 * `index` 单独带出来，是因为**比分按 `teams` 原序位置对位**，取的是该队在 `teams` 里的下标，不是盘口两侧
 * 的下标（token 顺序与 teams 顺序都各自保 gamma 原序，但两者不保证同序）。
 */
interface TeamMatch {
  readonly team: PredictionEventTeam | null;
  readonly index: number;
}

function matchTeam(token: OutcomeToken, teams: readonly PredictionEventTeam[]): TeamMatch {
  const index = teams.findIndex((team) => team.name === token.label);
  return { team: index === -1 ? null : (teams[index] ?? null), index };
}

/**
 * OutcomeToken + 对齐上的队伍 → game 卡一侧（展示名 + 队标 + 队色 + 比分 + WS token + 概率/价）。
 *
 * 队伍对不上 ⇒ **逐项独立降级**（无队标、无队色、无比分、名字退回 token label），
 * 🔴 **绝不因此不投影这张卡**——「卡片静默消失」是本仓复发四次的陷阱。
 *
 * `accent` 由调用方传入而不是这里算：它是**两队一起**的判定（撞色要看对面那队），单侧算不出来。
 */
function toGameOutcome(
  token: OutcomeToken,
  match: TeamMatch,
  scores: readonly [string, string] | null,
  accent: TeamAccent | null,
): GameOutcome {
  return {
    // 回落链 `alias → 队名 → 盘口 label`：两队盘上「队名 = 盘口 label」故前两级等价，但**三向盘的
    // 盘口 label 是 `"Yes"`**（每支是一条 Yes/No 腿）⇒ 少了中间那级，没有 alias 的足球队会印成 Yes。
    title: match.team?.alias ?? match.team?.name ?? token.label,
    tokenId: token.clobTokenId,
    chance: token.price,
    cents: priceToCents(token.price),
    logoUrl: match.team?.logo ?? null,
    accent,
    score: scores?.[match.index] ?? null,
    record: normalizeTeamRecord(match.team?.record ?? null),
  };
}

/** 决胜盘的两队 + 平局（选出来的 token 与其队伍对齐结果，供 `toGameOutcome` 消费）。 */
interface MoneylineSides {
  readonly a: { readonly token: OutcomeToken; readonly match: TeamMatch };
  readonly b: { readonly token: OutcomeToken; readonly match: TeamMatch };
  /** 三向盘的平局腿 Yes 侧；两向盘 / 没挂平局腿 → null。 */
  readonly draw: OutcomeToken | null;
}

/**
 * 两侧选取的三种结局——**「不是赛盘」与「是赛盘但坏了」必须分得开**：前者要回落到通用 binary/multi
 * 分支（`games` tag 也挂在兄弟衍生 event 上，一律不出卡会让它们整片消失），后者要**整场不出卡**
 * （票 04：多腿的胜负盘集合配不出两队 = 坏数据，落到 multi 会印出一行 `Draw (A vs. B)` 候选）。
 */
type MoneylineSelection =
  | { readonly kind: "sides"; readonly sides: MoneylineSides }
  | { readonly kind: "unrenderable" }
  | { readonly kind: "not-game" };

/** `projectGameCard` 的结局（同 `MoneylineSelection` 的三分支，`sides` 换成投影好的卡）。 */
type GameCardResult =
  | { readonly kind: "card"; readonly card: GamePredictionCardView }
  | { readonly kind: "unrenderable" }
  | { readonly kind: "not-game" };

/**
 * 决胜盘的两侧选取——上游有**两种形态**，判据按结构（腿的两侧 label 是不是 Yes/No），⛔ 不按联赛白名单：
 *
 * 1. **两队盘**（NFL / 电竞 / 网球 / MLB 实测全是）：一条 `moneyline` market，两侧 label 就是队名。
 * 2. **三向盘**（足球，票 04）：**每支一条 Yes/No 腿**（同为 `moneyline`），腿名在 `groupItemTitle`
 *    —— 两条逐字等于 `teams[].name`、一条是 `Draw (A vs. B)`。
 *
 * 🔴 存量缺陷就出在这里：Yes/No 腿也满足 `isMoneyline`（`sportsMarketType` 对且恰 2 token）⇒ 旧代码的
 * 「取第一条 moneyline」在足球上取到的是一条腿，卡上两侧印成 `Yes` / `No`、队伍资料全对不上。
 */
function selectMoneylineSides(event: PredictionEvent): MoneylineSelection {
  const teams = event.teams;
  // 形态判据（两向 / 三向 / 不是赛盘）**与详情投影共用一份**——见 `detectMoneylineShape` 的红字。
  const shape = detectMoneylineShape(event.markets);
  if (shape.kind === "none") return { kind: "not-game" };
  if (shape.kind === "two-way") {
    // isMoneyline 已保证恰 2 token；双守卫满足 TS 的 noUncheckedIndexedAccess。
    // 保 Gamma 顺序、不假设 home/away 语义（token 顺序不稳定，见 PredictionMarket 注释）。
    const [teamA, teamB] = shape.market.tokens;
    if (!teamA || !teamB) return { kind: "not-game" };
    return {
      kind: "sides",
      sides: {
        a: { token: teamA, match: matchTeam(teamA, teams) },
        b: { token: teamB, match: matchTeam(teamB, teams) },
        draw: null,
      },
    };
  }
  const moneylines = shape.legs;
  // 定序取 **`teams[]` 顺序**、不是 market 顺序：上游把 Draw 排在两队中间，跟着 market 序走会在腿缺席
  // 时把平局印成一支队。⛔ 也不回落「硬取前两条腿」（把 Draw 当队印出去比不印更难发现）。
  const usedLegIds = new Set<string>();
  const paired = teams.flatMap((team, index) => {
    // 🔴 **一条腿只配一次**：两队同名（实测坏数据场 `Odisha FC vs. Odisha FC`）时不去重的话，两侧会
    // 配到同一条腿 ⇒ 卡上「自己打自己」，两侧同价同链接。
    const leg = moneylines.find((m) => m.groupItemTitle === team.name && !usedLegIds.has(m.id));
    // Yes 侧 = 「这一支赢」，No 侧（「这一支不赢」）丢弃——**业务选择归投影**，ACL 只做搬运。
    const token = leg?.yesToken ?? null;
    if (!leg || !token) return [];
    usedLegIds.add(leg.id);
    return [{ token, match: { team, index } }];
  });
  const [a, b] = paired;
  // 恰两支配得上才出卡：配不齐时这张卡的两侧根本印不出来，而半张三向卡表达不出「缺的是谁」。
  if (paired.length !== 2 || !a || !b) return { kind: "unrenderable" };
  // 平局腿只从**没被当成队伍用掉的**腿里挑（队名恰好以 `Draw` 开头时，那条腿已经是某一队的了）。
  const drawLeg = moneylines.find((m) => !usedLegIds.has(m.id) && isDrawLeg(m));
  return { kind: "sides", sides: { a, b, draw: drawLeg?.yesToken ?? null } };
}

/**
 * game 事件 → game 卡（ADR-0078 D3）。gate = 挂 `games` tag（比赛盘标记）；select = `sportsMarketType`
 * 为 `moneyline` 的决胜盘（多-market 赛事里精确定位，「首个 2-队盘」会错选 child_moneyline 分局盘），
 * 两向 / 三向两种形态见 `selectMoneylineSides`。
 *
 * 返回**三种结局**（不是 `card | null`）：调用方要据此在「回落常规投影」与「整场不出卡」之间选一条，
 * 而这两条的前提（gate + select）**只该判一次**——在调用方重述一遍 `hasTag("games")` 就是在等它漂。
 */
function projectGameCard(event: PredictionEvent): GameCardResult {
  if (!event.hasTag("games")) return { kind: "not-game" };
  const selection = selectMoneylineSides(event);
  if (selection.kind !== "sides") return selection;
  // 比分两位是**位置对位**（第一位属 `teams[0]`），恰两队时这层对位才成立——三队以上是猜。
  const scores = event.teams.length === 2 ? parseTeamScores(event.score) : null;
  const { a, b, draw } = selection.sides;
  const [accentA, accentB] = resolveTeamAccents(
    a.match.team?.color ?? null,
    b.match.team?.color ?? null,
  );
  return {
    kind: "card",
    card: {
      kind: "game",
      ...baseFields(event),
      live: event.live,
      ended: event.ended,
      startTimeIso: event.startTimeIso,
      outcomes: pairScores([
        toGameOutcome(a.token, a.match, scores, accentA),
        toGameOutcome(b.token, b.match, scores, accentB),
      ]),
      draw:
        draw === null
          ? null
          : { tokenId: draw.clobTokenId, chance: draw.price, cents: priceToCents(draw.price) },
      spread: projectSpreadColumn(event),
      total: projectTotalColumn(event),
      gameNumber: parseGameNumber(event.period),
      finished: isFinishedGame(event),
      leagueSlug: resolveGameLeagueSlug(event),
    },
  };
}

/**
 * SPREAD 列（PRD B1/B2）：按项目的档映射表选出主线 market，两侧各成一格。
 *
 * 🔴 **两侧靠 `outcomes` 的位置分让分方向**（实测：`outcomes[0]` 就是吃 `line` 的被让分方，
 * findings/r1 §4，MLB / 网球 / 电竞三个项目上各自复核过）——这是本仓少有的**位置契约**：
 * 其余「两侧」都按 label 定位（Yes/No、Up/Down、Over/Under），而让分两侧都是队名，label 里
 * 没有任何能分出方向的信息。上游哪天换序，症状是**让分方向印反**（不是缺格），故写在这里点名。
 *
 * 缺线值 ⇒ 整列缺（`—`）：格上要印的就是「队短名 + 线值」，没有线值这一格印不出任何有意义的东西。
 */
function projectSpreadColumn(event: PredictionEvent): GamePredictionCardView["spread"] {
  const market = selectGameOddsMarket(
    event.markets,
    GAME_SPREAD_MARKET_TYPES,
    isRenderableSpreadMarket,
  );
  const line = market?.line ?? null;
  if (!market || line === null) return null;
  const [favorite, underdog] = market.tokens;
  if (!favorite || !underdog) return null;
  return [
    toSpreadSide(favorite, line, event.teams),
    toSpreadSide(underdog, line.negated(), event.teams),
  ];
}

function toSpreadSide(
  token: OutcomeToken,
  line: BigNumber,
  teams: readonly PredictionEventTeam[],
): GameSpreadSide {
  return {
    tokenId: token.clobTokenId,
    // 队伍对不上就用盘口 label（网球的让分盘 label 本来就是姓氏 `"Brouwer"`，比队名更适合格子）
    title: matchTeam(token, teams).team?.alias ?? token.label,
    line,
    chance: token.price,
    cents: priceToCents(token.price),
  };
}

/**
 * TOTAL 列（PRD B1/B2）：同 SPREAD 的选取，但两侧**按 label 定位**（`Over`/`Under`）——
 * 这一档的两侧有明确语义，没有理由退回数组下标。两侧线值相同（就是那条总分线）。
 */
function projectTotalColumn(event: PredictionEvent): GamePredictionCardView["total"] {
  const market = selectGameOddsMarket(
    event.markets,
    GAME_TOTAL_MARKET_TYPES,
    isRenderableTotalMarket,
  );
  const line = market?.line ?? null;
  const over = market?.overToken ?? null;
  const under = market?.underToken ?? null;
  if (line === null || over === null || under === null) return null;
  return [toTotalSide(over, "over", line), toTotalSide(under, "under", line)];
}

function toTotalSide(
  token: OutcomeToken,
  side: GameTotalSide["side"],
  line: BigNumber,
): GameTotalSide {
  return {
    tokenId: token.clobTokenId,
    side,
    line,
    chance: token.price,
    cents: priceToCents(token.price),
  };
}

/**
 * 比分是**整列的**：一侧解不出（未命中白名单 / 那一队与盘口对不上）⇒ 两侧一起清空。
 *
 * 半列比分会让两行错位，而「缺的是谁的比分」这条信息卡上根本表达不出来。收在这里而不是壳里，是因为
 * 它是对投影自身输出的纯派生——壳只剩「进行中才印」那半条（那条要 `now`，投影里没有时钟）。
 */
function pairScores(
  outcomes: readonly [GameOutcome, GameOutcome],
): readonly [GameOutcome, GameOutcome] {
  const [a, b] = outcomes;
  if (a.score !== null && b.score !== null) return outcomes;
  return [
    { ...a, score: null },
    { ...b, score: null },
  ];
}

/**
 * 事件流 → 卡片列表（所有浏览面通用：crypto/weather/facet）。**保序**（BFF 已按 volume 降序）；`up-or-down`
 * 盘 → updown 卡、game 盘 → game 卡、其余按 event kind 分流 binary/multi，`unsupported` / 无可渲染行的事件
 * 过滤掉（不静默截断）。
 */
export function projectPredictionCards(events: readonly PredictionEvent[]): PredictionCardView[] {
  const cards: PredictionCardView[] = [];
  for (const event of events) {
    const card = projectPredictionCard(event);
    if (card) cards.push(card);
  }
  return cards;
}

/**
 * event → 卡片视图模型：`up-or-down` 盘（`marketType` tag）优先 → updown 卡（Up/Down ≠ Yes/No，需专属分支）；
 * 其余按 `kind` 分流。`unsupported` / 无可渲染行 → null（页面据此过滤）。
 */
export function projectPredictionCard(event: PredictionEvent): PredictionCardView | null {
  // up-or-down 盘 → updown 卡；结构不符（非单 Up/Down 盘）落回常规投影（多半 null）。
  if (event.marketType === "up-or-down") {
    const updown = projectUpDownCard(event);
    if (updown) return updown;
  }
  // game 盘（挂 games tag 的体育/电竞赛事）→ game 卡；非 game / 无决胜盘落回常规投影（多半 unsupported→null）。
  const game = projectGameCard(event);
  if (game.kind === "card") return game.card;
  // 🔴 是一场比赛（多腿胜负盘）却配不出两队 = 坏数据场（实测 `Odisha FC vs. Odisha FC`：两队同名 +
  // `teams` 为空）⇒ **整场不出卡**（票 04）。⛔ 不许落到通用 multi 分支——那会把三向的三条腿印成一张
  // 「候选列表」卡，其中一行赫然是 `Draw (A vs. B)`。
  if (game.kind === "unrenderable") return null;
  switch (event.kind) {
    case "binary":
      return projectBinaryCard(event);
    case "multi":
      return projectMultiCard(event);
    case "unsupported":
      return null;
  }
}

function baseFields(event: PredictionEvent): PredictionCardBase {
  return {
    eventId: event.id,
    slug: event.slug,
    title: event.title,
    imageUrl: event.imageUrl,
    volume: event.volume,
    endDateIso: event.endDateIso,
  };
}

function projectBinaryCard(event: PredictionEvent): BinaryPredictionCardView | null {
  const yesToken = event.binaryMarket?.yesToken;
  if (!yesToken) return null;
  return {
    kind: "binary",
    ...baseFields(event),
    yesTokenId: yesToken.clobTokenId,
    yesChance: yesToken.price,
    yesCents: priceToCents(yesToken.price),
    noCents: priceToCents(complementPrice(yesToken.price)),
  };
}

function projectMultiCard(event: PredictionEvent): MultiPredictionCardView | null {
  const outcomes = event.markets
    .flatMap((market): Omit<MultiOutcomeRow, "paletteIndex">[] => {
      const yesToken = market.yesToken;
      const chance = market.chance;
      // groupItemTitle 可为 null（如 moneyline 腿）→ 无法命名该行，守卫跳过。
      if (market.groupItemTitle === null || yesToken === null || chance === null) return [];
      return [
        {
          marketId: market.id,
          yesTokenId: yesToken.clobTokenId,
          title: market.groupItemTitle,
          chance,
        },
      ];
    })
    // 编号在**排序前**：paletteIndex 绑存活腿的 Gamma 原始位次，跨刷新恒定（见字段注释）。
    .map((row, paletteIndex): MultiOutcomeRow => ({ ...row, paletteIndex }))
    // chance 经 safeBN 归一化恒非 NaN，comparedTo 不返回 null；`?? 0` 仅为满足类型。
    .sort((a, b) => b.chance.comparedTo(a.chance) ?? 0);
  if (outcomes.length === 0) return null;
  return { kind: "multi", ...baseFields(event), outcomes };
}
