/**
 * Staking domain —— HYPE 委托给验证人(DPoS)。见 contexts/staking/CONTEXT.md、ADR-0107。
 * 与 Vaults(USDC 策略)语言 disjoint。读模型 = 边界归一化投影(ADR-0009)。
 *
 * 单位约定(validatorSummaries 实测 + 官方 bundle 钉死)：
 *  - validatorSummaries[].stake = wei(8 位小数)→ 投影时 ÷1e8 归一化为十进制 HYPE
 *  - commission / predictedApr / uptimeFraction = 0–1 小数 → 投影 ×100 归一化为百分比字符串
 *  - delegatorSummary / delegations / delegatorRewards / delegatorHistory 的金额
 *    = 已是十进制 HYPE 字符串(原样)
 */
import type { Address } from "@sigla/shared-kernel";

/**
 * 可质押的 token = HyperCore 原生 HYPE，在 spot meta 里以此 coin 名出现（staking 账户与 spot
 * 余额是同一种 token，经 cDeposit / cWithdraw 互转）。下游按它在 spot 估值器里查 HYPE/USDC 价。
 */
export const STAKING_TOKEN_COIN = "HYPE";

/** HYPE 代币 wei 小数位(validatorSummaries.stake 与三个写 action 的 `wei` 都用)。 */
export const HYPE_WEI_DECIMALS = 8;

/** staking → spot 提取队列窗口 = 7 天(官方 bundle 常量 6048e5)。 */
export const STAKING_WITHDRAWAL_WINDOW_MS = 604_800_000;

/**
 * validatorSummaries[].stats 的统计窗口 key。
 * UI 三档 24h / 7D / 30D 逐字对应 day / week / month;`allTime` 官方页面不暴露但 wire 有。
 */
export type StatsBucket = "day" | "week" | "month" | "allTime";

/** 官方 Validator Performance 表默认窗口 = week(7D)。 */
export const DEFAULT_STATS_BUCKET: StatsBucket = "week";

/** UI 暴露的三档,顺序即官方选择器顺序。 */
export const SELECTABLE_STATS_BUCKETS: readonly StatsBucket[] = ["day", "week", "month"];

/** 单个统计窗口下的 validator 表现(0–1 小数原样,归一化留给 row 投影)。 */
export interface ValidatorStats {
  readonly uptimeFraction: string;
  /**
   * 预测年化(0–1 小数)。官方 tooltip 明确其定义：
   * `(全局 APR，假设零 commission 零 downtime) × (1 − commission) × (窗口内 uptime)`
   * —— 即**已扣 commission 与 uptime**,展示时不得再乘 (1 − commission)。
   */
  readonly predictedApr: string;
  readonly nSamples: number;
}

/** Validator 读模型投影(validatorSummaries)。金融值全 string,stats 按 bucket 原样保留。 */
export interface Validator {
  readonly address: Address;
  /** 出块签名地址,与 `address`(委托地址)不同。 */
  readonly signer: Address;
  readonly name: string;
  readonly description: string;
  /** 佣金率百分比字符串(已 ×100,如 "4")。 */
  readonly commissionPct: string;
  /** validator 总质押(十进制 HYPE,已 ÷1e8)。 */
  readonly stakeHype: string;
  readonly isActive: boolean;
  readonly isJailed: boolean;
  /** jailed 后可解禁时间(ms);wire 缺省为 null。 */
  readonly unjailableAfterMs: number | null;
  readonly nRecentBlocks: number;
  /** 按窗口的表现;wire 缺哪档就没哪档。 */
  readonly stats: Readonly<Partial<Record<StatsBucket, ValidatorStats>>>;
}

/** 用户对单个 validator 的委托(delegations)。 */
export interface Delegation {
  readonly validator: Address;
  /** 委托量(十进制 HYPE)。 */
  readonly amountHype: string;
  /** 1 天 undelegate 锁定到期(ms since epoch);未到期该笔不可解委托。 */
  readonly lockedUntilMs: number;
}

/** 用户质押概览(delegatorSummary)。金额全十进制 HYPE 字符串。 */
export interface StakingSummary {
  /** 已委托(真正赚 reward 的)。"Your Stake" 头部口径取此。 */
  readonly delegatedHype: string;
  /** staking 账户内未委托的闲置("Available to Stake")。 */
  readonly undelegatedHype: string;
  /** 7 天提取队列中的。 */
  readonly pendingWithdrawalHype: string;
  readonly nPendingWithdrawals: number;
}

/** delegatorRewards 单条(source 两态官方都展示,只有"累计用户收益"口径才滤 commission)。 */
export interface StakingRewardEntry {
  readonly timeMs: number;
  readonly source: "delegation" | "commission";
  readonly amountHype: string;
}

/** delegatorHistory 的动作分类(官方 `pq(entry)` 的四态)。 */
export type StakingActionKind = "deposit" | "delegate" | "undelegate" | "withdrawal";

/** 质押动作流水读模型(delegatorHistory 投影)。 */
export interface StakingAction {
  /**
   * 行身份,唯一且确定性,**不依赖排序结果或页码**(SIGLA-1329)。
   * finalized withdrawal 的 `hash` 协议层恒为全零,不能当身份用,见 `mapStakingActions`。
   */
  readonly id: string;
  readonly hash: string;
  readonly timeMs: number;
  readonly kind: StakingActionKind;
  readonly amountHype: string;
  /** 仅 delegate / undelegate 有;其余 null。 */
  readonly validator: Address | null;
  /** 仅 withdrawal 有;其余 null。 */
  readonly withdrawalPhase: "initiated" | "finalized" | null;
  /** 仅 initiated 的 withdrawal 有 = timeMs + 7d;其余 null。 */
  readonly completionMs: number | null;
  /**
   * 该 initiated withdrawal 是否已被同额 finalized 配对掉(= 已完成)。
   * 非 initiated 恒 false。判据见 CONTEXT「PendingWithdrawal」。
   */
  readonly isSettled: boolean;
}

/** spot ↔ staking 余额互转意图(`toStaking` true = cDeposit,false = cWithdraw)。 */
export interface StakingTransferIntent {
  /** 用户输入的十进制 HYPE。 */
  readonly hype: string;
  readonly toStaking: boolean;
}

/** tokenDelegate action 意图(委托/解委托)。经 master 钱包 user-signed EIP-712(ADR-0107 D2)。 */
export interface TokenDelegateIntent {
  readonly validator: Address;
  /** 用户输入的十进制 HYPE。 */
  readonly hype: string;
  readonly isUndelegate: boolean;
}
