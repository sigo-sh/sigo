/**
 * predictionDetailViewModel — 详情页的**纯格式化** helper（派生已在 @sigla/prediction domain 完成）。
 */
import type BigNumber from "bignumber.js";

import type {
  DetailOutcomeRow,
  DetailOutcomeSide,
  DetailOutcomeTier,
  GameOddsTier,
  PriceHistoryInterval,
} from "@sigla/prediction";
import { formatSignedLine } from "@sigla/prediction/shell";
import { formatCapacityQuote, formatRatioPercent, formatWireQuote } from "@sigla/shared-kernel";

/**
 * 「屏上这块数据属于**上一个** event」时的处理（Addendum 12）——两个 body 与图表卡共用。
 *
 * 切窗后 `useEventBySlug` 靠 `keepPreviousData` 把旧 event 留在屏上（不塌页），代价是那半拍里
 * 读数属于上一窗。这条把那些面标成在刷新：
 * - `opacity-50` + 过渡 —— 诚实（数字确实还没换），且**不动布局**（不塌就是本票的全部目的）。
 * - 🔴 `pointer-events-none` —— **不是装饰是安全闸**：票据与盘口那一刻挂的还是**上一窗的
 *   tokenId**，放着能点就等于放着让用户对上一盘下单。只读面（图 / stat）跟着一起掐无副作用。
 * - `aria-busy` 由调用方一并加（读屏用户同样有权知道这块在刷新）。
 *
 * 命中预取时这一态**根本不出现**（缓存命中 ⇒ 无 placeholder 阶段）。
 */
export function stalePanelClass(stale: boolean): string {
  return stale ? "pointer-events-none opacity-50 transition-opacity" : "transition-opacity";
}

/** 时间框按钮 → CLOB interval（findings/01 §3.2）。 */
export interface Timeframe {
  readonly label: string;
  readonly interval: PriceHistoryInterval;
}

export const TIMEFRAMES: readonly Timeframe[] = [
  { label: "1H", interval: "1h" },
  { label: "6H", interval: "6h" },
  { label: "1D", interval: "1d" },
  { label: "1W", interval: "1w" },
  { label: "1M", interval: "1m" },
  { label: "ALL", interval: "max" },
];

export const DEFAULT_TIMEFRAME: PriceHistoryInterval = "1m";

/**
 * 区间变动 → `▴18.0 pts` / `▾18.0 pts`（pts = 概率 × 100）；无 → null。
 *
 * **箭头而非 `+/-`**：稿与官方都用三角（官方那处印的是 `▾25%`）。**单位仍写 `pts` 不写 `%`**
 * ——那个数是**百分点**差，官方拿 `%` 印百分点是它自己的口误，照抄会让人读成相对涨跌
 * （32%→7% 是 −25 个点，不是 −25%）。ADR-0065 A-16.4 显式记账。
 */
export interface DeltaLabel {
  readonly text: string;
  readonly positive: boolean;
}

export function formatDelta(delta: BigNumber | null): DeltaLabel | null {
  if (delta === null) return null;
  const positive = delta.isPositive() || delta.isZero();
  const pts = formatRatioPercent(delta.abs(), 1);
  return { text: `${positive ? "▴" : "▾"}${pts} pts`, positive };
}

/**
 * 票据摘要（Total / To win）→ `$18,962.11`：**协议量化门**（FLOOR）。
 *
 * 判据是「用户点确认后真会提交的那笔」的预览——预览宁可少不可多（ADR-0132 决策 1）。
 * 派生在内核算完，这里只格式化。
 */
export function formatTicketPreviewUsd(value: BigNumber): string {
  return `$${formatWireQuote(value)}`;
}

/**
 * 票据 Balance 行的渲染态。判据是**「解析出 active 账户了吗」，不是门态**——余额零签名可读，
 * 在 `NeedsEnableTrading` 就该可见（用户正是在那一刻决定「先签授权还是先充值」）。
 *
 * - `hidden` —— 没有账户（未连钱包 / 角色不对）。**不渲 `—`**：一个当前无论如何填不满的槽，
 *   渲出来就是对用户的承诺违约（沿 `PredictionPage` `ActivityState` 的既有教条）；此时 CTA
 *   本就是「连接钱包」，语义不缺。
 * - `loading` —— 地址有了、余额在途。这是**暂态不是空槽**，占位是诚实的。
 * - `error` —— 读失败。这里 `—` 反而对：槽可填、只是这一刻没读到。
 *   🔴 **绝不能退化成 `$0.00`**——那会让有钱的用户以为钱丢了（同 Cash 卡「不臆造 0」）。
 */
export type TicketBalanceView =
  | { readonly kind: "hidden" }
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "value"; readonly text: string };

export interface TicketBalanceInput {
  /** active 账户是否已解析出来。 */
  readonly hasAccount: boolean;
  /** 链上 pUSD 余额；`undefined` = 还没读到。 */
  readonly balance: BigNumber | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
}

export function ticketBalanceView({
  hasAccount,
  balance,
  isLoading,
  isError,
}: TicketBalanceInput): TicketBalanceView {
  if (!hasAccount) return { kind: "hidden" };
  // 余额是下单的容量上限：显示值不得多于真实可花的 pUSD（ADR-0132 决策 1，容量门方向不随权威源变）。
  if (balance !== undefined) return { kind: "value", text: `$${formatCapacityQuote(balance)}` };
  // 顺序要紧：有缓存值时即便正在后台重取也照显旧值（上面已 return），不闪骨架。
  if (isError) return { kind: "error" };
  if (isLoading) return { kind: "loading" };
  // 账户有了、查询还没启动（enabled 刚翻）——按在途处理，不闪空。
  return { kind: "loading" };
}

/**
 * 线值印法**按档分**：SPREAD 带符号（首侧 `-1.5` / 次侧 `+1.5`——符号是「主线换了侧」的唯一信号），
 * TOTAL 是一条总分线、两侧同值，带正号会读成让分（`Total +7.5` 是错的）。
 */
function formatTierLine(tier: GameOddsTier, line: BigNumber): string {
  return tier === "spread" ? formatSignedLine(line) : line.toString();
}

/**
 * 三档行的行名 = **自有档名 + 线值**（`Moneyline` / `Spread -1.5` / `Total 7.5`，PRD H4）。
 *
 * ⛔ **不抄上游 `groupItemTitle`**：跨项目形态失控（网球带整个赛事名、CS2 带队伍缩写），且 MLB/NFL
 * 的 moneyline 压根没有该字段（今天回落成首队队名）。档名取**与行卡表头同一份词表** ⇒ 行卡点哪一档、
 * 详情页就认哪个名。
 *
 * `tier === null` 的行**自带名字**（binary 的 `Yes` / multi 候选 / 足球三向 ML 的三条腿）⇒ 照印
 * `label`：那三条腿印档名会撞成三个 `Moneyline`。
 */
export function outcomeRowLabel(
  row: DetailOutcomeRow,
  tierLabels: Record<GameOddsTier, string>,
): string {
  if (row.tier === null) return row.label;
  const name = tierLabels[row.tier.tier];
  return row.tier.line === null ? name : `${name} ${formatTierLine(row.tier.tier, row.tier.line)}`;
}

/**
 * 一侧的按钮名 = **侧名 + 该侧线值**（`Spirit -1.5` / `MOUZ +1.5` / `Over 7.5`）；没有线值的侧
 * （MONEYLINE / 普通盘）照印侧名。符号由 domain 算完（`DetailOutcomeSide.line`），这里只格式化。
 */
export function outcomeSideLabel(tier: DetailOutcomeTier | null, side: DetailOutcomeSide): string {
  if (tier === null || side.line === null) return side.label;
  return `${side.label} ${formatTierLine(tier.tier, side.line)}`;
}
