/**
 * raw HL DTO → staking 读模型的边界归一化投影(ADR-0009)。
 * 本层定义自有 raw 入参形状(消费字段),与 SDK 结构兼容但不直接耦合 SDK 类型——
 * 同 vaults 的 VaultStatsRow 模式;infrastructure 的 StakingInfoClient 返回结构满足这些形状。
 *
 * 单位归一化(wire 实测,见 domain/Staking.ts + CONTEXT)：
 *  - stake(wei,8 位整数)÷1e8 → 十进制 HYPE
 *  - commission / uptimeFraction / predictedApr 是 0–1 **小数字符串**,原样带进 stats,
 *    ×100 的归一化留到 row 投影(stakingRows)那一步,免得跨 bucket 重复算
 *  - delegated / amount / totalAmount 是十进制 HYPE 字符串(原样)
 */
import { safeBN, type Address } from "@sigla/shared-kernel";

import {
  HYPE_WEI_DECIMALS,
  STAKING_WITHDRAWAL_WINDOW_MS,
  type Delegation,
  type StakingAction,
  type StakingRewardEntry,
  type StakingSummary,
  type StatsBucket,
  type Validator,
  type ValidatorStats,
} from "../domain/Staking";

interface RawValidatorStat {
  readonly uptimeFraction: string;
  readonly predictedApr: string;
  readonly nSamples: number;
}

export interface RawValidatorSummary {
  readonly validator: Address;
  readonly signer: Address;
  readonly name: string;
  readonly description: string;
  readonly nRecentBlocks: number;
  /** wei(8 位小数)整数。 */
  readonly stake: number;
  readonly isJailed: boolean;
  readonly unjailableAfter?: number | null;
  readonly isActive: boolean;
  /** 0–1 小数字符串。 */
  readonly commission: string;
  readonly stats: ReadonlyArray<readonly [StatsBucket, RawValidatorStat]>;
}

export interface RawDelegatorSummary {
  readonly delegated: string;
  readonly undelegated: string;
  readonly totalPendingWithdrawal: string;
  readonly nPendingWithdrawals: number;
}

export interface RawDelegation {
  readonly validator: Address;
  readonly amount: string;
  readonly lockedUntilTimestamp: number;
}

export type RewardSource = "delegation" | "commission";
export interface RawDelegatorReward {
  readonly time: number;
  readonly source: RewardSource;
  readonly totalAmount: string;
}

/** delegatorHistory 的 delta 三态联合(官方 `pq(entry)` 的判别顺序)。 */
export type RawStakingDelta =
  | { readonly cDeposit: { readonly amount: string } }
  | {
      readonly delegate: {
        readonly validator: Address;
        readonly amount: string;
        readonly isUndelegate: boolean;
      };
    }
  | {
      readonly withdrawal: {
        readonly amount: string;
        readonly phase: "initiated" | "finalized";
      };
    };

export interface RawDelegatorHistoryEntry {
  readonly time: number;
  readonly hash: string;
  readonly delta: RawStakingDelta;
}

function mapStats(
  raw: RawValidatorSummary["stats"],
): Readonly<Partial<Record<StatsBucket, ValidatorStats>>> {
  const stats: Partial<Record<StatsBucket, ValidatorStats>> = {};
  for (const [bucket, stat] of raw) {
    stats[bucket] = {
      uptimeFraction: stat.uptimeFraction,
      predictedApr: stat.predictedApr,
      nSamples: stat.nSamples,
    };
  }
  return stats;
}

export function mapValidators(raw: readonly RawValidatorSummary[]): Validator[] {
  return raw.map((v) => ({
    address: v.validator,
    signer: v.signer,
    name: v.name,
    description: v.description,
    commissionPct: safeBN(v.commission).times(100).toFixed(),
    stakeHype: safeBN(String(v.stake)).shiftedBy(-HYPE_WEI_DECIMALS).toFixed(),
    isActive: v.isActive,
    isJailed: v.isJailed,
    unjailableAfterMs: v.unjailableAfter ?? null,
    nRecentBlocks: v.nRecentBlocks,
    stats: mapStats(v.stats),
  }));
}

export function mapStakingSummary(raw: RawDelegatorSummary): StakingSummary {
  return {
    delegatedHype: raw.delegated,
    undelegatedHype: raw.undelegated,
    pendingWithdrawalHype: raw.totalPendingWithdrawal,
    nPendingWithdrawals: raw.nPendingWithdrawals,
  };
}

export function mapDelegations(raw: readonly RawDelegation[]): Delegation[] {
  return raw.map((d) => ({
    validator: d.validator,
    amountHype: d.amount,
    lockedUntilMs: d.lockedUntilTimestamp,
  }));
}

export function mapStakingRewards(raw: readonly RawDelegatorReward[]): StakingRewardEntry[] {
  return raw.map((r) => ({ timeMs: r.time, source: r.source, amountHype: r.totalAmount }));
}

/**
 * 已完成的 withdrawal —— **按金额 FIFO 配对**推出。
 *
 * wire 不给「这笔 initiated 对应哪笔 finalized」,官方按**同一金额**排队配对：时间升序遍历,
 * initiated 入队、finalized 出队,被出队的 initiated hash 即已完成。返回的是**已完成**集合,
 * 补集才是仍在 7 天队列里的那几笔。见 CONTEXT「PendingWithdrawal」。
 */
export function settledWithdrawalHashes(
  raw: readonly RawDelegatorHistoryEntry[],
): ReadonlySet<string> {
  const settled = new Set<string>();
  const queueByAmount = new Map<string, string[]>();
  const withdrawals = raw
    .filter((entry) => "withdrawal" in entry.delta)
    .sort((a, b) => a.time - b.time);

  for (const entry of withdrawals) {
    const { amount, phase } = (entry.delta as { withdrawal: { amount: string; phase: string } })
      .withdrawal;
    const queue = queueByAmount.get(amount) ?? [];
    queueByAmount.set(amount, queue);
    if (phase === "initiated") {
      queue.push(entry.hash);
    } else {
      const matched = queue.shift();
      if (matched !== undefined) settled.add(matched);
    }
  }
  return settled;
}

/** finalized withdrawal 不下发真实 tx hash,协议层填全零(任意长度的 `0x0…0`)。 */
function isZeroHash(hash: string): boolean {
  return /^0x0+$/i.test(hash);
}

/**
 * 行身份投影 —— hash 非零直接用(initiated / delegate / cDeposit 都有真 hash);
 * hash 全零(finalized withdrawal)时按 `${time}-${kind}-${amount}` 分组,
 * 组内按 **wire 原序**追加出现序号,确保确定性且与排序/分页无关(SIGLA-1329)。
 */
function assignActionIds(actions: ReadonlyArray<Omit<StakingAction, "id">>): StakingAction[] {
  const occurrence = new Map<string, number>();
  return actions.map((action) => {
    if (!isZeroHash(action.hash)) return { ...action, id: action.hash };
    const base = `${action.timeMs}-${action.kind}-${action.amountHype}`;
    const seq = (occurrence.get(base) ?? 0) + 1;
    occurrence.set(base, seq);
    return { ...action, id: `${base}#${seq}` };
  });
}

export function mapStakingActions(raw: readonly RawDelegatorHistoryEntry[]): StakingAction[] {
  const settled = settledWithdrawalHashes(raw);

  const actions = raw.map((entry): Omit<StakingAction, "id"> => {
    const base = { hash: entry.hash, timeMs: entry.time } as const;

    if ("cDeposit" in entry.delta) {
      return {
        ...base,
        kind: "deposit" as const,
        amountHype: entry.delta.cDeposit.amount,
        validator: null,
        withdrawalPhase: null,
        completionMs: null,
        isSettled: false,
      };
    }
    if ("delegate" in entry.delta) {
      const { validator, amount, isUndelegate } = entry.delta.delegate;
      return {
        ...base,
        kind: isUndelegate ? ("undelegate" as const) : ("delegate" as const),
        amountHype: amount,
        validator,
        withdrawalPhase: null,
        completionMs: null,
        isSettled: false,
      };
    }
    const { amount, phase } = entry.delta.withdrawal;
    const initiated = phase === "initiated";
    return {
      ...base,
      kind: "withdrawal" as const,
      amountHype: amount,
      validator: null,
      withdrawalPhase: phase,
      completionMs: initiated ? entry.time + STAKING_WITHDRAWAL_WINDOW_MS : null,
      isSettled: initiated && settled.has(entry.hash),
    };
  });

  return assignActionIds(actions);
}
