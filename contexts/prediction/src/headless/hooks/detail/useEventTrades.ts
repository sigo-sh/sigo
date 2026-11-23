/**
 * useEventTrades — 当前 event 的 RTDS optimistic buffer + REST all-participant 分页对账（#71/#72）。
 *
 * transport 订阅安装是 REST query 的前置闸，因此 snapshot 在途期间到达的 live frame 不会落进竞态缝。
 * offset 页保持串行无限滚动；断线后不假设 replay，而是用断线前 REST leading edge 作为 overlap 边界，
 * 做有限窗口轮询；上游没有 completion watermark，当前挂载一旦断线就不再重新声明 `Live`。
 */
import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";

import { reconcileEventTrades } from "../../../domain/calculators/order/eventTradeReconciliation";
import type { PredictionEventTrade } from "../../../domain/entities/PredictionEventTrade";
import {
  EVENT_TRADE_PAGE_LIMIT,
  fetchEventTrades,
  type EventTradePage,
} from "../../../infrastructure/data-api/fetchEventTrades";
import type { EventTradeConnectionState } from "../../../infrastructure/realtime/EventTradeTransport";
import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";

export interface UseEventTradesInput {
  readonly eventId: string;
  readonly eventSlug: string;
  readonly allowedConditionIds: readonly string[];
  readonly allowedAssetIds: readonly string[];
}

export interface UseEventTradesResult {
  readonly trades: readonly PredictionEventTrade[];
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly feedStatus: EventTradeFeedStatus;
  /** socket 已建立 + snapshot 成功 + 本次挂载没有已知 gap/schema/identity 风险。 */
  readonly isLive: boolean;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly isNextPageError: boolean;
  readonly fetchNextPage: () => void;
  readonly refetch: () => void;
}

export type EventTradeFeedStatus =
  "loading" | "live" | "empty" | "recovering" | "delayed" | "degraded" | "error";

interface EventTradeRecovery {
  readonly boundaryTransactionHash: string | null;
  readonly startedAt: number;
  readonly isDelayed: boolean;
}

interface EventTradeBuffer {
  readonly key: string;
  readonly generation: number;
  /** 同 feed 每次 socket open 递增；隔离上一连接周期的 REST promise。 */
  readonly connectionEpoch: number;
  /** 本次挂载、当前 connection epoch 已真正接受过 offset=0 REST snapshot。 */
  readonly acceptedSnapshotConnectionEpoch: number | null;
  readonly trades: readonly PredictionEventTrade[];
  readonly connectionState: EventTradeConnectionState;
  readonly hasSubscribed: boolean;
  readonly hasOpened: boolean;
  readonly confirmedBoundaryTransactionHash: string | null;
  readonly retainedConfirmedTrades: readonly PredictionEventTrade[];
  readonly recovery: EventTradeRecovery | null;
}

/** optimistic 对账与断线 gap repair 共用同一 polling cadence。 */
export const EVENT_TRADE_RECONCILE_INTERVAL_MS = 5_000;
/** RTDS fail closed 后改用低频 REST-only snapshot。 */
export const EVENT_TRADE_DEGRADED_POLL_INTERVAL_MS = 120_000;
/** 实测 REST 最长约两分钟才补齐断线样本；此前任何稳定 snapshot 都不足以证明 gap 闭合。 */
export const EVENT_TRADE_RECOVERY_WAIT_MS = 120_000;

function emptyBuffer(key: string, generation = 0): EventTradeBuffer {
  return {
    key,
    generation,
    connectionEpoch: 0,
    acceptedSnapshotConnectionEpoch: null,
    trades: [],
    connectionState: "connecting",
    hasSubscribed: false,
    hasOpened: false,
    confirmedBoundaryTransactionHash: null,
    retainedConfirmedTrades: [],
    recovery: null,
  };
}

function replaceConfirmedTransactionGroups(
  retained: readonly PredictionEventTrade[],
  pageTrades: readonly PredictionEventTrade[],
): readonly PredictionEventTrade[] {
  const pageTransactions = new Set(pageTrades.map((trade) => trade.transactionHash.toLowerCase()));
  return [
    ...pageTrades,
    ...retained.filter((trade) => !pageTransactions.has(trade.transactionHash.toLowerCase())),
  ];
}

function acceptRestPage(
  current: EventTradeBuffer,
  bufferKey: string,
  generation: number,
  page: EventTradePage,
  offset: number,
  observedAt: number,
  requestConnectionEpoch: number,
): EventTradeBuffer {
  if (current.key !== bufferKey || current.generation !== generation) return current;
  if (current.connectionEpoch !== requestConnectionEpoch) return current;
  const retainedConfirmedTrades = replaceConfirmedTransactionGroups(
    current.retainedConfirmedTrades,
    page.trades,
  );
  const accepted = {
    ...current,
    retainedConfirmedTrades,
    acceptedSnapshotConnectionEpoch:
      offset === 0 ? requestConnectionEpoch : current.acceptedSnapshotConnectionEpoch,
  };
  const recovery = accepted.recovery;
  if (recovery === null || offset !== 0) {
    return {
      ...accepted,
      confirmedBoundaryTransactionHash:
        offset === 0
          ? (page.trades[0]?.transactionHash.toLowerCase() ??
            accepted.confirmedBoundaryTransactionHash)
          : accepted.confirmedBoundaryTransactionHash,
    };
  }
  if (accepted.connectionState !== "open") {
    return {
      ...accepted,
      recovery: {
        ...recovery,
        isDelayed: observedAt - recovery.startedAt >= EVENT_TRADE_RECOVERY_WAIT_MS,
      },
    };
  }
  const isDelayed = observedAt - recovery.startedAt >= EVENT_TRADE_RECOVERY_WAIT_MS;
  return {
    ...accepted,
    recovery: {
      ...recovery,
      isDelayed,
    },
  };
}

export function useEventTrades(input: UseEventTradesInput): UseEventTradesResult {
  const { eventId, eventSlug } = input;
  const conditionScopeKey = [...input.allowedConditionIds].sort().join("|");
  const assetScopeKey = [...input.allowedAssetIds].sort().join("|");
  const transport = usePredictionRuntime().eventTradeTransport;
  const bufferKey = `${eventId}:${eventSlug}:${conditionScopeKey}:${assetScopeKey}`;
  const [buffer, setBuffer] = useState<EventTradeBuffer>(() => emptyBuffer(bufferKey));
  const active = buffer.key === bufferKey ? buffer : emptyBuffer(bufferKey, buffer.generation + 1);
  if (buffer.key !== bufferKey) setBuffer(active);
  const { generation } = active;
  const recoveryBoundaryForProof =
    active.connectionState === "open" ? (active.recovery?.boundaryTransactionHash ?? null) : null;
  const recoveryStartedAt = active.recovery?.startedAt ?? null;
  const recoveryIsDelayed = active.recovery?.isDelayed ?? false;

  useEffect(() => {
    if (eventId === "" || eventSlug === "") return;
    const unsubscribe = transport.subscribe(
      {
        eventSlug,
        allowedConditionIds: conditionScopeKey === "" ? [] : conditionScopeKey.split("|"),
        allowedAssetIds: assetScopeKey === "" ? [] : assetScopeKey.split("|"),
      },
      {
        onTrade: (trade) => {
          setBuffer((current) =>
            current.key === bufferKey && current.generation === generation
              ? { ...current, trades: [...current.trades, trade] }
              : current,
          );
        },
        onStateChange: (connectionState) => {
          setBuffer((current) => {
            if (current.key !== bufferKey || current.generation !== generation) return current;
            const shouldStartRecovery =
              connectionState === "closed" && current.hasOpened && current.recovery === null;
            return {
              ...current,
              connectionState,
              hasSubscribed: true,
              connectionEpoch: !current.hasSubscribed
                ? 1
                : connectionState === "open" && current.hasOpened
                  ? current.connectionEpoch + 1
                  : current.connectionEpoch,
              hasOpened: current.hasOpened || connectionState === "open",
              recovery: shouldStartRecovery
                ? {
                    boundaryTransactionHash: current.confirmedBoundaryTransactionHash,
                    startedAt: Date.now(),
                    isDelayed: false,
                  }
                : current.recovery,
            };
          });
        },
      },
    );
    return unsubscribe;
  }, [assetScopeKey, bufferKey, conditionScopeKey, eventId, eventSlug, generation, transport]);

  useEffect(() => {
    if (recoveryStartedAt === null || recoveryIsDelayed) return;
    const remainingMs = Math.max(0, recoveryStartedAt + EVENT_TRADE_RECOVERY_WAIT_MS - Date.now());
    const timer = setTimeout(() => {
      setBuffer((current) => {
        if (
          current.key !== bufferKey ||
          current.generation !== generation ||
          current.recovery?.startedAt !== recoveryStartedAt
        ) {
          return current;
        }
        return { ...current, recovery: { ...current.recovery, isDelayed: true } };
      });
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [bufferKey, generation, recoveryIsDelayed, recoveryStartedAt]);

  const query = useInfiniteQuery<
    EventTradePage,
    Error,
    EventTradePage[],
    readonly unknown[],
    number
    // eslint-disable-next-line @tanstack/query/exhaustive-deps -- live hashes 只收窄一次 REST 对账扫描，不属于 REST page cache identity。
  >({
    queryKey: [
      "prediction",
      "event-trades",
      bufferKey,
      generation,
      active.connectionEpoch,
      recoveryBoundaryForProof,
    ],
    queryFn: async ({ pageParam, signal }) => {
      const requestConnectionEpoch = active.connectionEpoch;
      const page = await fetchEventTrades({
        eventId,
        offset: pageParam,
        reconcileTransactionHashes:
          pageParam === 0
            ? [
                ...active.trades.map((trade) => trade.transactionHash),
                ...(recoveryBoundaryForProof === null ? [] : [recoveryBoundaryForProof]),
              ]
            : [],
        ...(pageParam === 0 && recoveryBoundaryForProof
          ? { leadingOverlapTransactionHash: recoveryBoundaryForProof }
          : {}),
        signal,
      });
      setBuffer((current) =>
        acceptRestPage(
          current,
          bufferKey,
          generation,
          page,
          pageParam,
          Date.now(),
          requestConnectionEpoch,
        ),
      );
      return page;
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.rawCount < EVENT_TRADE_PAGE_LIMIT
        ? undefined
        : allPages.length * EVENT_TRADE_PAGE_LIMIT,
    enabled: eventId !== "" && eventSlug !== "" && active.hasSubscribed,
    select: (data) => data.pages,
    refetchInterval: (currentQuery) => {
      const restTrades = (currentQuery.state.data?.pages ?? []).flatMap((page) => page.trades);
      if (active.connectionState === "degraded") {
        return EVENT_TRADE_DEGRADED_POLL_INTERVAL_MS;
      }
      if (
        active.recovery !== null ||
        reconcileEventTrades(restTrades, active.trades).hasOptimisticTrades
      ) {
        return EVENT_TRADE_RECONCILE_INTERVAL_MS;
      }
      return false;
    },
  });
  const restTrades = (query.data ?? []).flatMap((page) => page.trades);
  const currentRestTransactions = new Set(
    restTrades.map((trade) => trade.transactionHash.toLowerCase()),
  );
  const retainedConfirmedTrades = active.retainedConfirmedTrades.filter(
    (trade) => !currentRestTransactions.has(trade.transactionHash.toLowerCase()),
  );
  const authoritativeRestTrades = [...restTrades, ...retainedConfirmedTrades];
  const reconciled = reconcileEventTrades(authoritativeRestTrades, active.trades);

  const hasUsableData = reconciled.trades.length > 0;
  const isError = query.isError && !hasUsableData;
  const isLoading =
    eventId !== "" &&
    eventSlug !== "" &&
    !hasUsableData &&
    (!active.hasSubscribed || query.isLoading);
  const isLive =
    active.connectionState === "open" &&
    active.acceptedSnapshotConnectionEpoch === active.connectionEpoch &&
    active.recovery === null &&
    (query.isSuccess || query.isFetchNextPageError) &&
    !reconciled.hasIdentityCollision;
  const feedStatus: EventTradeFeedStatus = isError
    ? "error"
    : active.connectionState === "degraded" || reconciled.hasIdentityCollision
      ? "degraded"
      : active.recovery !== null
        ? active.recovery.isDelayed
          ? "delayed"
          : "recovering"
        : isLoading
          ? "loading"
          : isLive
            ? hasUsableData
              ? "live"
              : "empty"
            : "recovering";

  return {
    trades: reconciled.trades,
    isLoading,
    isError,
    feedStatus,
    isLive,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isNextPageError: query.isFetchNextPageError,
    fetchNextPage: () => void query.fetchNextPage({ cancelRefetch: false }),
    refetch: () => void query.refetch(),
  };
}
