import BigNumber from "bignumber.js";

import type { SettlementSurface } from "@sigla/approval-protocol";

// 交易策略（SIGLA-1833，ADR-0218 §2 / §4，spec `docs/bot/tool-architecture.md` §3）：所有者级，一所有者一份，名下 bot 共用。
// 档位 + 闸维度在这里定义（两壳经 `.` 门同读）；入参校验归 `tradingPolicySchema.ts`（服务端），闸怎么用它判意图归
// `calculators/write/writePolicyGate.ts`。
//
// - 两档：`per_trade`（每笔确认，默认）/ `auto`（闸内自动：闸内直接执行，越界转审批，触底线拒）。没有「全自动」。
// - 调松（{@link loosenedDimensions} 非空）只在手机会话（能力 `raisePolicyLimit`，ADR-0218 §3）；收紧三端都可以。
// - 平台上限（{@link TRADING_POLICY_BOUNDS}）是硬顶：每分钟 action 上限保 HL 地址额度与同出口 IP 邻居（ADR-0188 §2.5），
//   每日 action 预算给用户手动操作留余量（agent 的 L1 action 扣 master 地址额度）。
// - 日亏上限可调不可删（ADR-0218 §2 底线）：恒为正数，没有 null。

export const TRADING_MODES = ["per_trade", "auto"] as const;
export type TradingMode = (typeof TRADING_MODES)[number];

export interface TradingPolicy {
  readonly mode: TradingMode;
  /** 单笔 notional 上限（USD）：闸内自动档越过即转审批。 */
  readonly maxOrderNotionalUsd: string;
  /** 当日（UTC）bot 累计 notional 上限（USD）：闸内自动档越过即转审批。 */
  readonly maxDailyNotionalUsd: string;
  /** 日亏上限（USD，底线）：账户近 24 h 盈亏 ≤ −此值 ⇒ 拒开新仓（reduce-only 放行）。 */
  readonly maxDailyLossUsd: string;
  /** 当日（UTC）bot L1 action 预算（底线）。 */
  readonly dailyActionBudget: number;
  /** 滚动 60 s 内 bot L1 action 上限（底线）。 */
  readonly perMinuteActionLimit: number;
  /** 市场白名单（大写，匹配 perp coin / spot 基础币或 `BASE/USDC`）；null = 不限。 */
  readonly marketAllowlist: readonly string[] | null;
  /** 价格保护：限价对 mark 的最大不利偏离 / 批准时 mark 漂移上限，百分数（5 = 5%）。 */
  readonly maxAdverseDeviationPct: string;
  /** HL 声明维度：开仓时该币当前杠杆上限（整数倍）；null = 只受 HL 自身上限。 */
  readonly maxLeverage: number | null;
}

/** 会话签发端（谁改的策略 / kill switch；审计「哪个 client」）：不信客户端自报，Telegram 不是会话端。 */
export type SessionClient = Exclude<SettlementSurface, "telegram">;

/** kill switch（底线）：拉下即拒全部新写意图，不碰链上已挂单（ADR-0217 §2）。拉下三端都能，解除只在手机。 */
export interface KillSwitch {
  readonly engaged: boolean;
  /** 最近一次变化（ISO）与哪端操作的；从没动过为 null。 */
  readonly changedAt: string | null;
  readonly changedBy: SessionClient | null;
}

/** 所有者的策略设置（库里一行）。 */
export interface TradingPolicySettings {
  readonly policy: TradingPolicy;
  readonly killSwitch: KillSwitch;
  /** 最近一次改策略（ISO）；一直用默认为 null。 */
  readonly updatedAt: string | null;
}

/**
 * 默认（新所有者，SIGLA-1833 定稿，写回 spec §3）：
 * - 每笔确认档；价格保护 5%——高于市价单的 3% 滑点（市价单恒过），挡住限价写离 mark 很远的胖手指；
 * - 单笔 $100 / 当日 $1,000：闸内自动档的起步额度（每笔确认档里只作确认卡标注），想放宽到手机上调；
 * - 日亏 $200：按账户近 24 h 盈亏（含手动交易与未实现盈亏）算的冷静线，触线只拦开仓；
 * - 每日 100 个 action / 每分钟 10 个：bot 定位非高频，给手动操作留足地址额度；
 * - 不设白名单、不设杠杆上限（HL 自身上限照常）。
 */
export const DEFAULT_TRADING_POLICY: TradingPolicy = {
  mode: "per_trade",
  maxOrderNotionalUsd: "100",
  maxDailyNotionalUsd: "1000",
  maxDailyLossUsd: "200",
  dailyActionBudget: 100,
  perMinuteActionLimit: 10,
  marketAllowlist: null,
  maxAdverseDeviationPct: "5",
  maxLeverage: null,
};

/**
 * 减逐仓保证金后强平距离（|mark − 强平价| ÷ mark，百分数）的平台下限（SIGLA-1838，`hl__adjust_isolated_margin`，经授权定值）：低于它闸内
 * 自动档转人审（`liquidation_distance_low`），每笔确认档只作卡上标注。10% ≈ 10x 逐仓开仓时的距离——减保证金把仓位推到比这更近，就不该
 * 无人确认地发生。加保证金只减险，不受它约束。不是用户可调的维度（不进 `TradingPolicy`）。
 */
export const MARGIN_REMOVAL_MIN_LIQUIDATION_DISTANCE_PCT = "10";

export const DEFAULT_KILL_SWITCH: KillSwitch = { engaged: false, changedAt: null, changedBy: null };

/**
 * 平台硬顶（用户调不过去）。单笔下限 = HL $10 最小单（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order）；
 * 每分钟 10 = ADR-0188 §2.5；每日 1000 远低于 HL 地址额度的初始 10000 缓冲
 *（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits），给手动操作留余量。
 */
export const TRADING_POLICY_BOUNDS = {
  orderNotionalUsd: { min: "10", max: "1000000" },
  dailyNotionalUsd: { min: "10", max: "10000000" },
  dailyLossUsd: { min: "1", max: "10000000" },
  dailyActionBudget: { min: 1, max: 1000 },
  perMinuteActionLimit: { min: 1, max: 10 },
  adverseDeviationPct: { min: "0.5", max: "20" },
  leverage: { min: 1, max: 100 },
  allowlistSize: 50,
} as const;

export type TradingPolicyDimension = keyof TradingPolicy;

/** 「更大 = 更松」的数值维度。 */
const LOOSER_WHEN_HIGHER = [
  "maxOrderNotionalUsd",
  "maxDailyNotionalUsd",
  "maxDailyLossUsd",
  "dailyActionBudget",
  "perMinuteActionLimit",
  "maxAdverseDeviationPct",
] as const satisfies readonly TradingPolicyDimension[];

/**
 * `next` 相对 `current` 在哪些维度调松了（按 {@link TradingPolicy} 字段序）。空 = 原样或只收紧，三端都能提交；非空只在手机。
 * 白名单：去掉限制、或多出原来没有的市场都算调松；杠杆上限：从有到无、或调高算调松。
 */
export function loosenedDimensions(
  current: TradingPolicy,
  next: TradingPolicy,
): TradingPolicyDimension[] {
  const loosened = new Set<TradingPolicyDimension>();
  if (current.mode === "per_trade" && next.mode === "auto") loosened.add("mode");
  // 两边都是已过校验的十进制串 / 整数
  for (const key of LOOSER_WHEN_HIGHER)
    if (new BigNumber(next[key]).gt(current[key])) loosened.add(key);
  if (current.marketAllowlist !== null) {
    const allowed = new Set(current.marketAllowlist.map((symbol) => symbol.toUpperCase()));
    if (
      next.marketAllowlist === null ||
      next.marketAllowlist.some((symbol) => !allowed.has(symbol.toUpperCase()))
    )
      loosened.add("marketAllowlist");
  }
  if (
    current.maxLeverage !== null &&
    (next.maxLeverage === null || next.maxLeverage > current.maxLeverage)
  )
    loosened.add("maxLeverage");
  const order = Object.keys(DEFAULT_TRADING_POLICY) as TradingPolicyDimension[];
  return order.filter((key) => loosened.has(key));
}
