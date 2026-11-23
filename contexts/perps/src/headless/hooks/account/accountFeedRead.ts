/**
 * accountFeedRead —— perps 账户 feed 的 React 接入点（context 内部，不出 `.` 门；SIG-64）。
 *
 * 每个账户读 hook 都经这里取 store 并 retain：refcount 保证「同一地址只开一份订阅」（HL 对
 * user-specific 订阅有「最多 10 个 unique user」硬上限）。归一化与合帧都在 feed 里做完了，这一层
 * 只做订阅、切片，以及把状态位折成读 hook 对外的形状——与旧 React Query 结果同名同义
 * （`data` / `isLoading` / `isError` / `isSuccess` / `status` / `refetch`），壳消费方零改动；
 * 新增 `freshness` 供壳渲染 stale / lost（ADR-0324）。
 */
import { useEffect } from "react";
import { createStore } from "zustand/vanilla";

import type {
  AccountFeed,
  AccountFeedStatus,
  Address,
  FeedFreshness,
  FeedView,
  MarketDataDemand,
} from "@sigla/shared-kernel";

import type { PerpsAccountPayload } from "../../../infrastructure/account/perpsAccountFeeds";
import { useDisplayStore } from "../market-data/useDisplaySelection";

/** 两种状态共有的字段。 */
export interface AccountFeedReadBase {
  /** 在订、且还没拿到过任何一份（未连钱包 / 无数据需求时为 `false`，同旧 `enabled: false`）。 */
  readonly isLoading: boolean;
  /** HTTP 兜底连续失败达阈值；任何一帧成功落地即清除。 */
  readonly isError: boolean;
  /** 推送流的新鲜度（ADR-0324）：非 `fresh` 时数据来自 HTTP 兜底或停在最后一帧。 */
  readonly freshness: FeedFreshness;
  /** 写后回读 / 重试：WS 在推帧时原地跳过（HTTP 回读只会倒退），断流时立刻拉一份。 */
  readonly refetch: () => Promise<void>;
}

/**
 * 账户读 hook 对外的形状（字段语义对齐旧 React Query 结果）。判别联合同 React Query：
 * `isSuccess` / `status === "success"` 收窄出非空 `data`。
 */
export type AccountFeedRead<T> =
  | (AccountFeedReadBase & {
      readonly status: "success";
      readonly isSuccess: true;
      readonly data: T;
    })
  | (AccountFeedReadBase & {
      readonly status: "pending" | "error";
      readonly isSuccess: false;
      readonly data: T | undefined;
    });

type FeedState<T> = PerpsAccountPayload<T> & AccountFeedStatus;

/**
 * 未登录时的空 store（身份恒定）。`isLoading: false`——「没有账户」不是「还在读」，与旧实现
 * `enabled: !!address` 的 React Query 语义一致。
 */
const DISCONNECTED_STORE = createStore<FeedState<never>>(() => ({
  data: undefined,
  isLoading: false,
  isError: false,
  freshness: "stale",
}));

/**
 * 取该地址的 feed 视图，并按需求 retain（ADR-0130）：`data:false` 不 retain（refcount 归零即退订），
 * `display:false` 则订阅照旧、只是不合帧（要数据不要渲染）。
 */
export function useAccountFeedStore<S>(
  feed: AccountFeed<S>,
  address: Address | undefined,
  demand: MarketDataDemand,
): FeedView<S> | undefined {
  const { data, display } = demand;
  // 两份持有分两个 effect（同 spot `useSpotAccountStore`）：display 塞进同一个 effect 的依赖，翻转时先
  // cleanup 再 retain，唯一持有者会让 refs 瞬间归零——账户 feed 无宽限期，WS 当场退订重订。
  useEffect(
    () => (address && data ? feed.retain(address, { display: false }) : undefined),
    [feed, address, data],
  );
  useEffect(
    () => (address && data && display ? feed.retain(address) : undefined),
    [feed, address, data, display],
  );
  return address ? feed.storeFor(address) : undefined;
}

/** 把 feed 状态切成读 hook 的对外形状；各切片各自订阅，互不连带重渲。 */
export function useAccountFeedRead<T>(
  feed: AccountFeed<FeedState<T>>,
  address: Address | undefined,
  demand: MarketDataDemand,
): AccountFeedRead<T> {
  const store: FeedView<FeedState<T>> =
    useAccountFeedStore(feed, address, demand) ?? DISCONNECTED_STORE;
  // 🔒 读切片也走展示闸（ADR-0130 决策 2）：帧落在共享 store 上，另一屏还在展示时它照样在变。
  const { display } = demand;
  const data = useDisplayStore(store, (state) => state.data, display);
  const feedLoading = useDisplayStore(store, (state) => state.isLoading, display);
  const isError = useDisplayStore(store, (state) => state.isError, display);
  const freshness = useDisplayStore(store, (state) => state.freshness, display);
  const base: AccountFeedReadBase = {
    isLoading: address !== undefined && demand.data && feedLoading,
    isError,
    freshness,
    refetch: () => (address ? feed.refresh(address) : Promise.resolve()),
  };
  return toAccountFeedRead(base, data);
}

/** 由状态位与载荷定出判别联合的分支（feed 视图与纯 REST 读共用同一判据）。 */
export function toAccountFeedRead<T>(
  base: AccountFeedReadBase,
  data: T | undefined,
): AccountFeedRead<T> {
  if (!base.isError && data !== undefined) {
    return { ...base, status: "success", isSuccess: true, data };
  }
  return { ...base, status: base.isError ? "error" : "pending", isSuccess: false, data };
}
