import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type MarketDataDemand } from "@sigla/shared-kernel";

import type { OutcomeBrowseMarket } from "../../domain/entities/OutcomeQuestion";
import {
  projectOutcomeBrowseMarkets,
  type OutcomeMetaDto,
} from "../../infrastructure/outcomeUniverseDto";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

const EMPTY: ReadonlyArray<OutcomeBrowseMarket> = [];

export interface OutcomeMetaRead {
  readonly meta: OutcomeMetaDto | undefined;
  /** meta 首次加载中且未失败过（冷启 meta 已从落盘恢复时为 false；SIGLA-1359：失败后不回退为此态，避免与错误态来回切）。 */
  readonly isLoading: boolean;
  /** meta 无数据且失败过（含后台 `refetchInterval` 重试期间）。 */
  readonly isError: boolean;
  /** meta 已有成功快照：名单 / 标题 / 分类就位。 */
  readonly isReady: boolean;
  readonly refetch: () => Promise<void>;
}

/** `["outcome","meta",network]` 这条慢变读（mobile 可落盘）；`useOutcomeCatalog` 与 `useOutcomeUniverse` 共用。 */
export function useOutcomeMetaRead(demand: MarketDataDemand): OutcomeMetaRead {
  const runtime = useOutcomeRuntime();
  const gates = demandQueryGates(demand, true);
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169）
  const meta = useQuery({
    queryKey: ["outcome", "meta", runtime.network],
    queryFn: () => runtime.info.getOutcomeMetaDto(),
    ...gates,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
  const isReady = meta.data !== undefined;

  // RQ v5 `fetchState()` 在 data===undefined 时把 status 重置回 "pending"：refetchInterval
  // 每次重试一启动，query 的 isError 就先假性转回 false，isLoading 转回 true，直到这轮重试
  // 落定——若仍失败，整页会在加载态与错误态间来回闪。用渲染期 setState 记住"曾经失败过"，
  // 一旦有数据到达才清掉，让错误态在重试窗口内保持稳定（react.dev「在渲染期调整 state」模式）。
  const [hadFailed, setHadFailed] = useState(false);
  let nextHadFailed = hadFailed;
  if (isReady) {
    nextHadFailed = false;
  } else if (meta.isError) {
    nextHadFailed = true;
  }
  if (nextHadFailed !== hadFailed) {
    setHadFailed(nextHadFailed);
  }

  return {
    meta: meta.data,
    isLoading: meta.isLoading && !nextHadFailed,
    isError: !isReady && nextHadFailed,
    isReady,
    refetch: async () => {
      await meta.refetch();
    },
  };
}

/**
 * outcome 静态名单：只读 meta，不接 `ctxsFeed` / `midsFeed`，行情 tick 不触发重渲染。
 * 给只按 coin 对名称 / slot 的消费方（账户活动行）。概率 / mark / 量 / OI 恒为 `undefined`，
 * 要读这些字段用 `useOutcomeUniverse`。
 */
export function useOutcomeCatalog(demand: MarketDataDemand): {
  readonly markets: ReadonlyArray<OutcomeBrowseMarket>;
  readonly isError: boolean;
  readonly isReady: boolean;
  readonly refetch: () => Promise<void>;
} {
  const { meta, isError, isReady, refetch } = useOutcomeMetaRead(demand);
  return {
    markets: meta === undefined ? EMPTY : projectOutcomeBrowseMarkets(meta),
    isError,
    isReady,
    refetch,
  };
}
