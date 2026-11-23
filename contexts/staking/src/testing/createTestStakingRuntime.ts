/**
 * 测试用 Staking runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/staking")`，而是把它绑到
 * `stakingRuntimeSlot`，让**真 hook** 跑在假数据上。
 *
 * 装配与生产同一个 `createStakingRuntime`，只把 HL 两端换成替身：
 *   - HTTP：摆**领域形**数据（`Validator` / `StakingSummary` / `Delegation` / `StakingRewardEntry` /
 *     `StakingAction`），这里反向编成 wire 交给真 mapper，测试不必手搓 wire。函数形摆设每次取数都调用
 *     （抛错 / rejected promise = 读失败；按调用次数换返回值 = 写后回读拿到新值）。
 *   - 写口：`exchange` 替身（`cDeposit` / `cWithdraw` / `tokenDelegate` / `linkStakingUser`），
 *     未配的方法回 `{ status: "ok" }`；签名身份照生产由写 hook 从 Account Supplier 自取。
 */
import { safeBN, type Address } from "@sigla/shared-kernel";

import type { RawDelegatorHistoryEntry, RawValidatorSummary } from "../application/stakingMappers";
import {
  HYPE_WEI_DECIMALS,
  type Delegation,
  type StakingAction,
  type StakingRewardEntry,
  type StakingSummary,
  type Validator,
} from "../domain/Staking";
import { createStakingRuntime, type StakingRuntime } from "../headless/providers/stakingRuntime";
import type { StakingExchange } from "../infrastructure/StakingExchangeClient";
import type { StakingInfoClient } from "../infrastructure/StakingInfoRepository";

/** 值或每次取数时调用的函数（可抛错 / 返回 rejected promise 摆读失败）。 */
export type TestStakingSource<T, A extends unknown[] = []> = T | ((...args: A) => T | Promise<T>);

/** 用户态概览摆设（四路 HL 读口同源）：缺省的段落按「空账户」回。 */
export interface TestStakingOverview {
  readonly summary?: Partial<StakingSummary>;
  readonly delegations?: ReadonlyArray<Delegation>;
  readonly rewards?: ReadonlyArray<StakingRewardEntry>;
  /**
   * delegatorHistory 投影；按 kind 反编成 wire（hash / time / 金额 / validator 原样），
   * `completionMs` / `isSettled` / `id` 由真 mapper 重新推出（提取 = time + 7 天，同额 FIFO 配对）。
   */
  readonly actions?: ReadonlyArray<StakingAction>;
}

export interface TestStakingRuntimeOptions {
  /** 公共验证人列表；不给 = 空列表。 */
  readonly validators?: TestStakingSource<ReadonlyArray<Validator>>;
  /** 任一地址的用户概览；不给 = 空账户。 */
  readonly overview?: TestStakingSource<TestStakingOverview, [user: Address]>;
  /** 写口替身；未配的方法回 `{ status: "ok" }`。 */
  readonly exchange?: Partial<StakingExchange>;
  /** 原始 `StakingInfoClient` 读口替身（优先于上面的高层摆设）。 */
  readonly info?: Partial<StakingInfoClient>;
}

export interface TestStakingRuntime extends StakingRuntime {
  /** 写口替身（同一实例，供断言）。 */
  readonly exchange: StakingExchange;
}

const OK = { status: "ok" } as const;

function resolve<T, A extends unknown[]>(
  source: TestStakingSource<T, A> | undefined,
  fallback: T,
  ...args: A
): Promise<T> {
  if (source === undefined) return Promise.resolve(fallback);
  if (typeof source !== "function") return Promise.resolve(source);
  try {
    return Promise.resolve((source as (...a: A) => T | Promise<T>)(...args));
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

function toRawValidator(validator: Validator): RawValidatorSummary {
  return {
    validator: validator.address,
    signer: validator.signer,
    name: validator.name,
    description: validator.description,
    nRecentBlocks: validator.nRecentBlocks,
    stake: safeBN(validator.stakeHype).shiftedBy(HYPE_WEI_DECIMALS).toNumber(),
    isJailed: validator.isJailed,
    unjailableAfter: validator.unjailableAfterMs,
    isActive: validator.isActive,
    commission: safeBN(validator.commissionPct).div(100).toFixed(),
    stats: Object.entries(validator.stats).flatMap(([bucket, stat]) =>
      stat === undefined ? [] : [[bucket, stat] as const],
    ) as RawValidatorSummary["stats"],
  };
}

function toRawHistory(action: StakingAction): RawDelegatorHistoryEntry {
  const base = { time: action.timeMs, hash: action.hash };
  switch (action.kind) {
    case "deposit":
      return { ...base, delta: { cDeposit: { amount: action.amountHype } } };
    case "delegate":
    case "undelegate":
      return {
        ...base,
        delta: {
          delegate: {
            validator: (action.validator ?? "") as Address,
            amount: action.amountHype,
            isUndelegate: action.kind === "undelegate",
          },
        },
      };
    case "withdrawal":
      return {
        ...base,
        delta: {
          withdrawal: { amount: action.amountHype, phase: action.withdrawalPhase ?? "initiated" },
        },
      };
  }
}

export function createTestStakingRuntime(
  options: TestStakingRuntimeOptions = {},
): TestStakingRuntime {
  // 一次概览取数并发打四个读口：同一地址在途时共用一次摆设调用（函数形摆设按「取数次数」计，不按读口计）。
  const inflight = new Map<Address, Promise<TestStakingOverview>>();
  const overviewOf = (user: Address): Promise<TestStakingOverview> => {
    const pending = inflight.get(user);
    if (pending !== undefined) return pending;
    const next = resolve(options.overview, {}, user);
    inflight.set(user, next);
    const settle = () => void inflight.delete(user);
    next.then(settle, settle);
    return next;
  };
  const infoClient: StakingInfoClient = {
    validatorSummaries: async () => (await resolve(options.validators, [])).map(toRawValidator),
    delegatorSummary: async ({ user }) => {
      const summary = (await overviewOf(user)).summary ?? {};
      return {
        delegated: summary.delegatedHype ?? "0",
        undelegated: summary.undelegatedHype ?? "0",
        totalPendingWithdrawal: summary.pendingWithdrawalHype ?? "0",
        nPendingWithdrawals: summary.nPendingWithdrawals ?? 0,
      };
    },
    delegations: async ({ user }) =>
      ((await overviewOf(user)).delegations ?? []).map((delegation) => ({
        validator: delegation.validator,
        amount: delegation.amountHype,
        lockedUntilTimestamp: delegation.lockedUntilMs,
      })),
    delegatorRewards: async ({ user }) =>
      ((await overviewOf(user)).rewards ?? []).map((reward) => ({
        time: reward.timeMs,
        source: reward.source,
        totalAmount: reward.amountHype,
      })),
    delegatorHistory: async ({ user }) =>
      ((await overviewOf(user)).actions ?? []).map(toRawHistory),
    userFees: () => Promise.resolve({}),
    ...options.info,
  };
  const exchange: StakingExchange = {
    cDeposit: () => Promise.resolve(OK),
    cWithdraw: () => Promise.resolve(OK),
    tokenDelegate: () => Promise.resolve(OK),
    linkStakingUser: () => Promise.resolve(OK),
    ...options.exchange,
  };
  return {
    ...createStakingRuntime({ infoClient, createExchange: () => exchange }),
    exchange,
  };
}
