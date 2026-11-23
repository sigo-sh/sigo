/**
 * 测试用 Vaults runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/vaults")`，而是把它绑到
 * `vaultsRuntimeSlot`，让**真 hook** 跑在假数据上。
 *
 * 装配与生产同一个 `createVaultsRuntime`，只把 HL 两端换成替身；高层摆设直接落在 repository 读口上
 * （实例方法覆盖），测试摆领域对象即可，不必手搓 wire：
 *   - 列表：`discovery`（领域条目）→ 换成 stats-data 行 + 用户权益，经真 mapper 投影回来。
 *     ⚠️ `kind` / `symbol` / `description` 由 mapper 按名称 / 地址推导（protocol = HLP / Liquidator），
 *     摆 protocol vault 要用对应名称或地址。
 *   - 详情：`details`（领域 `VaultDetail`）→ 换成 `vaultDetails` 原始回包，经真 mapper 投影回来。
 *     ⚠️ `tvlUsd` 由 portfolio allTime 末点推导，`ageDays` / `snapshot` 取同 id 的 discovery 条目。
 *   - 账户态 / 账户活动：`accountSnapshots` / `activity` 按地址摆领域快照与行，WS 流在订阅建立后推一帧。
 */
import { safeBN, type Address, type Network } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { RawVaultDetail, RawVaultFollowerState } from "../application/vaultDetailMapper";
import type { VaultStatsRow } from "../application/vaultDiscoveryMapper";
import type {
  VaultDepositorEquity,
  VaultDetail,
  VaultDiscoveryItem,
  VaultFollowerState,
  VaultPortfolioRange,
} from "../domain/Vault";
import type {
  VaultActiveTwap,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultHistoryRead,
  VaultOpenOrdersFrame,
  VaultTwapHistoryEntry,
} from "../domain/VaultAccountActivity";
import type { VaultAddressSnapshot } from "../domain/VaultAccountState";
import type { VaultLedgerEvent } from "../domain/VaultLedgerEvent";
import type { VaultLedgerUpdate } from "../domain/VaultLedgerUpdate";
import {
  createVaultsRuntime,
  type VaultsRuntime,
  type VaultsRuntimeDeps,
} from "../headless/providers/vaultsRuntime";
import type {
  VaultActivityStream,
  VaultActivityStreamFrames,
} from "../infrastructure/VaultAccountActivityRepository";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 按地址（小写不敏感）摆的数据。 */
type ByAddress<T> = Readonly<Record<string, T>>;

/** 摆设：成功值 / 读失败 / 永不返回（loading）。 */
export type TestVaultsRead<T> = T | Error | "pending";

export interface TestVaultsActivity {
  readonly openOrders?: ByAddress<VaultOpenOrdersFrame>;
  readonly twapStates?: ByAddress<readonly VaultActiveTwap[]>;
  readonly orderHistory?: TestVaultsRead<ByAddress<readonly VaultHistoricalOrder[]>>;
  readonly twapHistory?: TestVaultsRead<ByAddress<readonly VaultTwapHistoryEntry[]>>;
  readonly twapSliceFills?: TestVaultsRead<ByAddress<readonly VaultFill[]>>;
  readonly fills?: TestVaultsRead<ByAddress<readonly VaultFill[]>>;
  readonly fundings?: TestVaultsRead<ByAddress<readonly VaultFunding[]>>;
  readonly ledgerUpdates?: TestVaultsRead<ByAddress<readonly VaultLedgerUpdate[]>>;
}

export interface TestVaultsRuntimeOptions {
  /** 默认 `"testnet"`。 */
  readonly network?: Network;
  /** 列表 / 详情共用的 stats-data（领域条目）；`yourDepositUsd > 0` 的条目同时进用户权益。 */
  readonly discovery?: TestVaultsRead<readonly VaultDiscoveryItem[]>;
  /** 原始 stats-data 行（优先于 `discovery`）。 */
  readonly stats?: readonly VaultStatsRow[];
  /** 用户权益（`userVaultEquities`）；不给 = 由 `discovery` 的存款推出。 */
  readonly equities?: TestVaultsRead<readonly VaultDepositorEquity[]>;
  /** 详情（领域对象，按 id 摆）；查不到的 id 回 `null`（not found）。 */
  readonly details?: TestVaultsRead<readonly VaultDetail[]>;
  /** 用户 vault 出入金账本（个人业绩读用）。 */
  readonly ledgerHistory?: readonly VaultLedgerEvent[];
  /** 账户态快照（按地址）；未摆的地址回空仓空余额。 */
  readonly accountSnapshots?: TestVaultsRead<readonly VaultAddressSnapshot[]>;
  readonly activity?: TestVaultsActivity;
  readonly sdk?: FakeSubscriptionClient;
}

export interface TestVaultsRuntime extends VaultsRuntime {
  /** WS 替身（账户态 / 活动以外的 channel）。 */
  readonly sdk: FakeSubscriptionClient;
}

function settle<T>(read: TestVaultsRead<T>): Promise<T> {
  if (read === "pending") return new Promise<T>(() => undefined);
  if (read instanceof Error) return Promise.reject(read);
  return Promise.resolve(read);
}

function lookup<T>(byAddress: ByAddress<T> | undefined, address: string): T | undefined {
  if (byAddress === undefined) return undefined;
  const key = Object.keys(byAddress).find((item) => item.toLowerCase() === address.toLowerCase());
  return key === undefined ? undefined : byAddress[key];
}

function perAddress<T>(
  read: TestVaultsRead<ByAddress<readonly T[]>> | undefined,
  addresses: readonly Address[],
): Promise<readonly (readonly T[])[]> {
  return settle(read ?? {}).then((byAddress) =>
    addresses.map((address) => lookup(byAddress, address) ?? []),
  );
}

function ratio(percent: string): number {
  return Number(safeBN(percent).div(100).toFixed());
}

/** 领域条目 → stats-data 行（mapper 的逆；kind / symbol / description 由 mapper 推导）。 */
export function testVaultStatsRow(
  item: VaultDiscoveryItem,
  nowMs: number = Date.now(),
): VaultStatsRow {
  return {
    apr: ratio(item.aprPct),
    pnls: Object.entries(item.snapshot).map(
      ([range, values]) => [range as VaultPortfolioRange, values ?? []] as const,
    ),
    summary: {
      name: item.name,
      vaultAddress: item.id as Address,
      leader: item.leader as Address,
      tvl: item.tvlUsd,
      isClosed: item.status === "closed",
      relationship: { type: "normal" },
      // 取当天正午，`ageDays` 截断后与条目一致。
      createTimeMillis: nowMs - item.ageDays * DAY_MS - DAY_MS / 2,
    },
  };
}

function rawFollower(follower: VaultFollowerState): RawVaultFollowerState {
  return {
    user: follower.user,
    vaultEquity: follower.vaultEquityUsd,
    pnl: follower.pnlUsd,
    allTimePnl: follower.allTimePnlUsd,
    daysFollowing: follower.daysFollowing,
    vaultEntryTime: follower.vaultEntryTime,
    lockupUntil: follower.lockupUntil,
  };
}

/** 领域详情 → `vaultDetails` 原始回包（mapper 的逆）。 */
export function testRawVaultDetail(detail: VaultDetail): RawVaultDetail {
  return {
    name: detail.name,
    vaultAddress: detail.id,
    leader: detail.parentVaultAddress ?? detail.leader,
    description: detail.description,
    portfolio: detail.portfolio.map((snapshot) => [
      snapshot.range,
      {
        accountValueHistory: snapshot.accountValueHistory.map(
          (point) => [point.timestamp, point.value] as const,
        ),
        pnlHistory: snapshot.pnlHistory.map((point) => [point.timestamp, point.value] as const),
        vlm: snapshot.volumeUsd,
      },
    ]),
    apr: ratio(detail.aprPct),
    followerState: detail.followerState === null ? null : rawFollower(detail.followerState),
    leaderFraction: ratio(detail.leaderFractionPct),
    leaderCommission: ratio(detail.leaderCommissionPct),
    followers: detail.followers.map(rawFollower),
    maxDistributable: Number(detail.maxDistributableUsd),
    maxWithdrawable: Number(detail.maxWithdrawableUsd),
    isClosed: detail.status === "closed",
    relationship: {
      type: detail.relationship,
      ...(detail.componentVaultAddresses.length > 0
        ? { data: { childAddresses: detail.componentVaultAddresses } }
        : {}),
    },
    allowDeposits: detail.allowDeposits,
    alwaysCloseOnWithdraw: detail.alwaysCloseOnWithdraw,
  };
}

const EMPTY_FRAMES: { readonly [K in VaultActivityStream]: VaultActivityStreamFrames[K] } = {
  openOrders: { orders: [], isTruncated: false },
  twapStates: [],
  userFills: [],
  userFillsAggregated: [],
  userFundings: [],
};

/** 未摆的 InfoClient 读口一律回空（vault 读全走上面的 repository 覆盖）。 */
function createEmptyInfoClient(): VaultsRuntimeDeps["infoClient"] {
  return new Proxy(
    {},
    {
      get: (_target, method: string) =>
        method === "then" ? undefined : () => Promise.resolve(null),
    },
  ) as VaultsRuntimeDeps["infoClient"];
}

export function createTestVaultsRuntime(options: TestVaultsRuntimeOptions = {}): TestVaultsRuntime {
  const sdk = options.sdk ?? new FakeSubscriptionClient();
  const runtime = createVaultsRuntime({
    ...sdk.realtime(),
    infoClient: createEmptyInfoClient(),
    network: options.network ?? "testnet",
  });

  const discovery = options.discovery ?? [];
  runtime.stats.listVaultStats = () =>
    options.stats !== undefined
      ? Promise.resolve(options.stats)
      : settle(discovery).then((items) => items.map((item) => testVaultStatsRow(item)));
  runtime.info.getUserVaultEquities = () =>
    options.equities !== undefined
      ? settle(options.equities)
      : settle(discovery).then((items) =>
          items
            .filter((item) => safeBN(item.yourDepositUsd).gt(0))
            .map((item) => ({
              vaultAddress: item.id as Address,
              equityUsd: item.yourDepositUsd,
              lockedUntilTimestamp: 0,
            })),
        );
  runtime.info.getVaultDetails = (vaultAddress) =>
    settle(options.details ?? []).then((details) => {
      const detail = details.find((item) => item.id.toLowerCase() === vaultAddress.toLowerCase());
      return detail === undefined ? null : testRawVaultDetail(detail);
    });
  runtime.info.getVaultLedgerHistory = () => Promise.resolve(options.ledgerHistory ?? []);

  runtime.accountState.read = (addresses) =>
    settle(options.accountSnapshots ?? []).then((snapshots) =>
      addresses.map(
        (address) =>
          snapshots.find((item) => item.address.toLowerCase() === address.toLowerCase()) ?? {
            address,
            perp: { accountValue: "0", positions: [] },
            spot: [],
          },
      ),
    );
  runtime.accountState.subscribe = () => () => undefined;

  const activity = options.activity ?? {};
  runtime.accountActivity.subscribe = (stream, addresses, onFrame) => {
    let active = true;
    // 订阅建立后推一帧（异步一拍，同 HL 订阅即推快照）。
    queueMicrotask(() => {
      if (!active) return;
      for (const address of addresses) {
        const seeded =
          stream === "openOrders"
            ? lookup(activity.openOrders, address)
            : stream === "twapStates"
              ? lookup(activity.twapStates, address)
              : undefined;
        onFrame(address, (seeded ?? EMPTY_FRAMES[stream]) as never);
      }
    });
    return () => {
      active = false;
    };
  };
  runtime.accountActivity.readOrderHistory = (addresses) =>
    perAddress(activity.orderHistory, addresses);
  runtime.accountActivity.readTwapHistory = (addresses) =>
    perAddress(activity.twapHistory, addresses);
  runtime.accountActivity.readTwapSliceFills = (addresses) =>
    perAddress(activity.twapSliceFills, addresses);
  const historyRead = <T>(rows: readonly (readonly T[])[]): readonly VaultHistoryRead<T>[] =>
    rows.map((items) => ({ rows: items, coversFrom: null }));
  runtime.accountActivity.readFills = (addresses) =>
    perAddress(activity.fills, addresses).then(historyRead);
  runtime.accountActivity.readFundingHistory = (addresses) =>
    perAddress(activity.fundings, addresses).then(historyRead);
  runtime.accountActivity.readLedgerUpdates = (address) =>
    perAddress(activity.ledgerUpdates, [address]).then(([rows]) => ({
      rows: rows ?? [],
      coversFrom: null,
    }));

  return { ...runtime, sdk };
}
