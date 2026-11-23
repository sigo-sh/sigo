/**
 * Vault Account State 流水侧 hooks（两壳共用）：挂单 / 订单历史 / TWAP 三子表 / 成交 / 资金费。
 *
 * 被观察地址集合同 `useVaultAccountState`（Parent Vault = 自身 + 全部 Component Vault，普通 vault = 只有
 * 自身），各地址记录在 `@sigla/vaults` 的投影里合并、按时间倒序——壳只渲染，计数与行同源。
 *
 * - 挂单 / 运行中 TWAP：共享 WS 连接上按地址订阅，每帧替换该地址快照（实时）。
 * - 订单历史：按需（`enabled`）一次 HTTP，与交易页订单历史同口径（不轮询）。
 * - TWAP 历史 / 子单成交：按需 HTTP + 10s 轮询（与 perps TWAP 子表同节奏）。
 * - 成交 / 资金费：按需（`enabled`）HTTP 首帧 + 同期 WS 增量并入（实时，编排决策 3）。WS 重订时的快照
 *   （成交 30 条 / 资金费 100 条）同样求并集，补上 tab 离开期间的空档。
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import {
  mergeVaultFillHistory,
  mergeVaultFills,
  mergeVaultFundingHistory,
  mergeVaultFundings,
  mergeVaultOrderHistory,
  mergeVaultTwapActive,
  mergeVaultTwapHistory,
  projectVaultOpenOrders,
} from "../../application/vaultAccountActivity";
import { observedVaultAddresses } from "../../application/vaultAccountState";
import type { VaultDetail } from "../../domain/Vault";
import type {
  VaultActiveTwap,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultHistoryRead,
  VaultOpenOrdersState,
  VaultTwapHistoryEntry,
} from "../../domain/VaultAccountActivity";
import type {
  VaultActivityStream,
  VaultActivityStreamFrames,
} from "../../infrastructure/VaultAccountActivityRepository";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";

export type VaultActivityDetail =
  Pick<VaultDetail, "id" | "componentVaultAddresses"> | null | undefined;

/** 一张合并表的读状态。`isLoading` = 全部地址首帧未齐；`isError` = 任一地址读失败（不展示缺腿的表）。 */
export interface VaultActivityRead<T> {
  readonly rows: readonly T[];
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => void;
}

export interface VaultOpenOrdersRead {
  /** 全部地址首帧到齐前为 undefined。 */
  readonly state: VaultOpenOrdersState | undefined;
  readonly isLoading: boolean;
}

export interface VaultTwapActivityRead {
  readonly active: VaultActivityRead<VaultActiveTwap>;
  readonly history: VaultActivityRead<VaultTwapHistoryEntry>;
  readonly sliceFills: VaultActivityRead<VaultFill>;
}

const TWAP_POLL_MS = 10_000;

const NO_REFETCH = (): void => undefined;

export function activityRead<T>(query: {
  readonly data: readonly T[] | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
}): VaultActivityRead<T> {
  return {
    rows: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: () => {
      void query.refetch();
    },
  };
}

interface StreamStore<T> {
  /** 这批帧属于哪个地址集合（地址集合变了旧帧作废）。 */
  readonly key: string;
  readonly byAddress: ReadonlyMap<Address, T>;
}

const EMPTY_FRAMES: ReadonlyMap<Address, never> = new Map<Address, never>();

/** 按地址订阅一条 WS 流；全部地址首帧到齐才返回帧数组（与地址集合同序）。 */
function useVaultAddressStream<K extends VaultActivityStream>(
  addresses: readonly Address[],
  stream: K,
): readonly VaultActivityStreamFrames[K][] | undefined {
  const runtime = useVaultsRuntime();
  const addressesKey = addresses.join(",");
  const [store, setStore] = useState<StreamStore<VaultActivityStreamFrames[K]>>({
    key: "",
    byAddress: EMPTY_FRAMES,
  });

  // 外部系统订阅（WS）：每帧替换该地址的快照。
  useEffect(() => {
    if (addressesKey === "") return undefined;
    const observed = addressesKey.split(",") as Address[];
    return runtime.accountActivity.subscribe(stream, observed, (address, frame) => {
      setStore((previous) => {
        const byAddress = new Map(
          previous.key === addressesKey ? previous.byAddress : EMPTY_FRAMES,
        );
        byAddress.set(address, frame);
        return { key: addressesKey, byAddress };
      });
    });
  }, [runtime, stream, addressesKey]);

  if (addresses.length === 0 || store.key !== addressesKey) return undefined;
  const frames = addresses.map((address) => store.byAddress.get(address));
  return frames.every((frame) => frame !== undefined) ? frames : undefined;
}

function vaultActivityQueryKey(kind: string, addresses: readonly Address[]) {
  return ["vaults", "accountActivity", kind, ...addresses] as const;
}

/** 追加流：成交（含 Aggregate 版）/ 资金费。 */
type VaultAppendStream = "userFills" | "userFillsAggregated" | "userFundings";

/**
 * 追加流的历史表首帧在 30s 内复用：HLP 一次成交首帧要 8 个地址 × 2000 条（IP 权重约 960 / 1200 每分钟），
 * 来回切 tab 不能每次重拉；离开期间的空档由重订时的 WS 快照并集补上。
 */
const APPEND_STREAM_STALE_MS = 30_000;

/**
 * 每地址在缓存里至多留这么多条（与 HL `userFills` 单次上限、perps 账户流的 2000 条缓存同量级）：HLP 每秒
 * 十余笔成交，页面停留期间 WS 增量不能无界增长。
 */
const APPEND_STREAM_MAX_ROWS = 2_000;

function appendedRecordTime(record: VaultFill | VaultFunding): number {
  return "tid" in record ? record.timestamp : record.time;
}

/**
 * 增量并入后按上限截掉最旧的；被截掉就把覆盖下沿推进到留下的最早一条（合并表据此截齐，不露缺腿的尾巴）。
 * WS 只推新记录，不补回被 HL 截掉的旧记录，所以下沿只会前移。
 */
function capAppended<Rows extends readonly (VaultFill | VaultFunding)[]>(
  rows: Rows,
  read: { readonly coversFrom: number | null },
): { readonly rows: Rows; readonly coversFrom: number | null } {
  const oldestKept = rows[APPEND_STREAM_MAX_ROWS - 1];
  if (rows.length <= APPEND_STREAM_MAX_ROWS || oldestKept === undefined) {
    return { rows, coversFrom: read.coversFrom };
  }
  const floor = appendedRecordTime(oldestKept);
  return {
    // 同一记录类型的数组截前段，元素类型不变。
    rows: rows.slice(0, APPEND_STREAM_MAX_ROWS) as readonly (VaultFill | VaultFunding)[] as Rows,
    coversFrom: Math.max(read.coversFrom ?? floor, floor),
  };
}

/**
 * 追加流并入 HTTP 首帧：`enabled` 期间按地址订阅，每帧并入 query cache 里该地址那份（`union` 去重）。
 * 首帧未到时丢弃（HTTP 首帧会包含它）。
 */
function useVaultAppendStream<K extends VaultAppendStream>(
  addresses: readonly Address[],
  stream: K,
  queryKind: string,
  enabled: boolean,
  union: (
    previous: VaultActivityStreamFrames[K],
    incoming: VaultActivityStreamFrames[K],
  ) => VaultActivityStreamFrames[K],
): void {
  const runtime = useVaultsRuntime();
  const queryClient = useQueryClient();
  const addressesKey = addresses.join(",");

  // 外部系统订阅（WS）：增量写进 React Query cache。
  useEffect(() => {
    if (!enabled || addressesKey === "") return undefined;
    const observed = addressesKey.split(",") as Address[];
    const queryKey = vaultActivityQueryKey(queryKind, observed);
    return runtime.accountActivity.subscribe(stream, observed, (address, frame) => {
      const index = observed.indexOf(address);
      // cache 形状 = 各地址的 `VaultHistoryRead`；rows 的类型即该流的帧类型。
      queryClient.setQueryData<
        readonly (Omit<VaultHistoryRead<never>, "rows"> & {
          readonly rows: VaultActivityStreamFrames[K];
        })[]
      >(queryKey, (previous) =>
        previous?.map((read, at) =>
          at === index ? capAppended(union(read.rows, frame), read) : read,
        ),
      );
    });
  }, [runtime, queryClient, stream, queryKind, enabled, addressesKey, union]);
}

/**
 * 追加流的重取（staleTime 过期 / 重试）不覆盖缓存：与已并入的 WS 增量求并集——HTTP 快照取的是请求那一刻，
 * 在途期间 WS 推来的记录不能因为重取落地而消失。记录不可变（成交 / 结算只增不改），并集无副作用。
 */
async function readUnionedWithCache<T>(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  read: () => Promise<readonly VaultHistoryRead<T>[]>,
  union: (previous: readonly T[], incoming: readonly T[]) => readonly T[],
): Promise<readonly VaultHistoryRead<T>[]> {
  const fresh = await read();
  const cached = queryClient.getQueryData<readonly VaultHistoryRead<T>[]>(queryKey);
  return cached === undefined
    ? fresh
    : fresh.map((entry, at) => ({ ...entry, rows: union(cached[at]?.rows ?? [], entry.rows) }));
}

const unionFills = (
  previous: readonly VaultFill[],
  incoming: readonly VaultFill[],
): readonly VaultFill[] => mergeVaultFills([incoming, previous]);

const unionFundings = (
  previous: readonly VaultFunding[],
  incoming: readonly VaultFunding[],
): readonly VaultFunding[] => mergeVaultFundings([incoming, previous]);

/** 挂单（合并后按时间倒序、截 100；`isTruncated` 时计数印 `(100+)`）。 */
export function useVaultOpenOrders(detail: VaultActivityDetail): VaultOpenOrdersRead {
  const addresses = observedVaultAddresses(detail);
  const frames = useVaultAddressStream(addresses, "openOrders");
  return {
    state: frames ? projectVaultOpenOrders(frames) : undefined,
    isLoading: addresses.length > 0 && frames === undefined,
  };
}

/** 订单历史（全部地址合并、按状态时间倒序、不截断）。`enabled` = 该表正被展示。 */
export function useVaultOrderHistory(
  detail: VaultActivityDetail,
  options: { readonly enabled: boolean },
): VaultActivityRead<VaultHistoricalOrder> {
  const runtime = useVaultsRuntime();
  const addresses = observedVaultAddresses(detail);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；地址集合才是查询身份
  const query = useQuery({
    queryKey: vaultActivityQueryKey("orderHistory", addresses),
    queryFn: () => runtime.accountActivity.readOrderHistory(addresses),
    select: mergeVaultOrderHistory,
    enabled: options.enabled && addresses.length > 0,
  });
  return activityRead(query);
}

/** TWAP 三子表。运行中恒订（tab 计数要用）；历史 / 子单成交只在 `historyEnabled` 时取。 */
export function useVaultTwapActivity(
  detail: VaultActivityDetail,
  options: { readonly historyEnabled: boolean },
): VaultTwapActivityRead {
  const runtime = useVaultsRuntime();
  const addresses = observedVaultAddresses(detail);
  const activeFrames = useVaultAddressStream(addresses, "twapStates");
  const enabled = options.historyEnabled && addresses.length > 0;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；地址集合才是查询身份
  const history = useQuery({
    queryKey: vaultActivityQueryKey("twapHistory", addresses),
    queryFn: () => runtime.accountActivity.readTwapHistory(addresses),
    select: mergeVaultTwapHistory,
    enabled,
    refetchInterval: TWAP_POLL_MS,
  });
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；地址集合才是查询身份
  const sliceFills = useQuery({
    queryKey: vaultActivityQueryKey("twapSliceFills", addresses),
    queryFn: () => runtime.accountActivity.readTwapSliceFills(addresses),
    select: mergeVaultFills,
    enabled,
    refetchInterval: TWAP_POLL_MS,
  });
  return {
    active: {
      rows: activeFrames ? mergeVaultTwapActive(activeFrames) : [],
      isLoading: addresses.length > 0 && activeFrames === undefined,
      // WS 流断线由 SDK 自动重订，没有「失败终态」。
      isError: false,
      refetch: NO_REFETCH,
    },
    history: activityRead(history),
    sliceFills: activityRead(sliceFills),
  };
}

/**
 * 成交（Trade History）：全部地址合并、按 tid 去重、按成交时间倒序，按各地址覆盖下沿截齐（不另设行数上限）。`aggregate` = 官方 Aggregate
 * 开关（HL `aggregateByTime`，HTTP 与 WS 两侧同开同关）；`enabled` = 该表正被展示。
 */
export function useVaultTradeHistory(
  detail: VaultActivityDetail,
  options: { readonly enabled: boolean; readonly aggregate: boolean },
): VaultActivityRead<VaultFill> {
  const runtime = useVaultsRuntime();
  const queryClient = useQueryClient();
  const addresses = observedVaultAddresses(detail);
  const enabled = options.enabled && addresses.length > 0;
  const queryKind = options.aggregate ? "fillsAggregated" : "fills";
  const queryKey = vaultActivityQueryKey(queryKind, addresses);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime / queryClient 与 Provider 同寿；地址集合 + 聚合口径才是查询身份
  const query = useQuery({
    queryKey,
    queryFn: () =>
      readUnionedWithCache(
        queryClient,
        queryKey,
        () => runtime.accountActivity.readFills(addresses, options.aggregate),
        unionFills,
      ),
    select: mergeVaultFillHistory,
    enabled,
    staleTime: APPEND_STREAM_STALE_MS,
  });
  useVaultAppendStream(
    addresses,
    options.aggregate ? "userFillsAggregated" : "userFills",
    queryKind,
    enabled,
    unionFills,
  );
  return activityRead(query);
}

/**
 * 资金费（Funding History）：每地址每币每整点一行、不轧差，按结算时间倒序。每地址取最近的结算
 * （HTTP 窗口见 `VaultAccountActivityRepository.readFundingHistory`），之后随 WS 推送追加。
 */
export function useVaultFundingHistory(
  detail: VaultActivityDetail,
  options: { readonly enabled: boolean },
): VaultActivityRead<VaultFunding> {
  const runtime = useVaultsRuntime();
  const queryClient = useQueryClient();
  const addresses = observedVaultAddresses(detail);
  const enabled = options.enabled && addresses.length > 0;
  const queryKey = vaultActivityQueryKey("funding", addresses);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime / queryClient 与 Provider 同寿；地址集合才是查询身份
  const query = useQuery({
    queryKey,
    queryFn: () =>
      readUnionedWithCache(
        queryClient,
        queryKey,
        () => runtime.accountActivity.readFundingHistory(addresses),
        unionFundings,
      ),
    select: mergeVaultFundingHistory,
    enabled,
    staleTime: APPEND_STREAM_STALE_MS,
  });
  useVaultAppendStream(addresses, "userFundings", "funding", enabled, unionFundings);
  return activityRead(query);
}
