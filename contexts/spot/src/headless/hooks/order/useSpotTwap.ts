/**
 * 现货 TWAP 读 hooks —— 底部 TWAP 面板三子表取数（Active / History / Fill History）。
 *
 * 三个 HL channel 都是**用户级**（同时含 perp 与 spot 母单），spot 侧在 infra 就按
 * `classifyMarket(coin)` 切出自己的那半，故本层拿到的已是纯现货数据。
 * - **Active**（`useSpotTwapStates`）：`twapStates` 仅 WS（无 HTTP 源），直订阅 + 归一化为
 *   `SpotTwapOrder`；成功终止后靠下一帧自然移除该行（不乐观移除）。
 * - **History / Fill**（`useSpotTwapHistory` / `useSpotTwapSliceFills`）：HTTP 快照 + 惰性 WS
 *   增量（`useSpotTwapHistoryStream` / `useSpotTwapSliceFillsStream`，停在对应子表才订）；
 *   refetchInterval 作断线兜底。
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import type {
  SpotTwapActive,
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
} from "../../../domain/account/SpotAccountDto";
import {
  spotTwapFillFromDto,
  spotTwapOrderFromActive,
  spotTwapOrderFromHistoryEntry,
  type SpotTwapFill,
  type SpotTwapOrder,
} from "../../../domain/entities/SpotTwapOrder";
import type { SpotInfoRepository } from "../../../infrastructure/SpotInfoRepository";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

/** 追加流保留上限（与面板可视规模匹配，防长跑会话无限增长）。 */
const MAX_ROWS = 500;

export const spotTwapHistoryKey = (addr: Address | undefined, info: SpotInfoRepository) =>
  ["spot", "twapHistory", addr, info] as const;
export const spotTwapSliceFillsKey = (addr: Address | undefined, info: SpotInfoRepository) =>
  ["spot", "twapSliceFills", addr, info] as const;

/** 一次状态事件 = 一行：`twapId-status-time` 去重。 */
function historyRowKey(entry: SpotTwapHistoryEntry): string {
  return `${String(entry.twapId ?? "?")}-${entry.status}-${String(entry.time)}`;
}

export function mergeSpotTwapHistory(
  prev: ReadonlyArray<SpotTwapHistoryEntry> | undefined,
  incoming: ReadonlyArray<SpotTwapHistoryEntry>,
  isSnapshot: boolean,
): ReadonlyArray<SpotTwapHistoryEntry> {
  const base = isSnapshot ? [] : (prev ?? []);
  const seen = new Set<string>();
  const merged: SpotTwapHistoryEntry[] = [];
  for (const entry of [...incoming, ...base]) {
    const key = historyRowKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
    if (merged.length >= MAX_ROWS) break;
  }
  return merged;
}

export function mergeSpotTwapFills(
  prev: ReadonlyArray<SpotTwapSliceFillDto> | undefined,
  incoming: ReadonlyArray<SpotTwapSliceFillDto>,
  isSnapshot: boolean,
): ReadonlyArray<SpotTwapSliceFillDto> {
  const base = isSnapshot ? [] : (prev ?? []);
  const seen = new Set<number>();
  const merged: SpotTwapSliceFillDto[] = [];
  for (const fill of [...incoming, ...base]) {
    if (seen.has(fill.tid)) continue;
    seen.add(fill.tid);
    merged.push(fill);
    if (merged.length >= MAX_ROWS) break;
  }
  return merged;
}

/** 运行中的现货 TWAP（twapStates，纯 WS）。每帧全量替换；addr 变化即清空。 */
export function useSpotTwapStates(addr: Address | undefined): {
  readonly data: ReadonlyArray<SpotTwapOrder>;
  readonly isLoading: boolean;
} {
  const runtime = useSpotRuntime();
  const [states, setStates] = useState<ReadonlyArray<SpotTwapActive> | undefined>(undefined);
  const [lastAddr, setLastAddr] = useState(addr);

  // addr 变化（登出/切换账户）时在渲染期清空，避免上一个账户的行残留。
  if (lastAddr !== addr) {
    setLastAddr(addr);
    setStates(undefined);
  }

  useEffect(() => {
    if (!addr) return;
    return runtime.sub.subscribeTwapStates(addr, setStates);
  }, [addr, runtime]);

  return {
    data: (states ?? []).map(spotTwapOrderFromActive),
    isLoading: addr !== undefined && states === undefined,
  };
}

/** 现货 TWAP 历史（HTTP 快照 + WS 增量）。倒序（新在前）。 */
export function useSpotTwapHistory(addr: Address | undefined): {
  readonly data: ReadonlyArray<SpotTwapOrder>;
  readonly isLoading: boolean;
} {
  const runtime = useSpotRuntime();
  const query = useQuery<ReadonlyArray<SpotTwapHistoryEntry>, Error, ReadonlyArray<SpotTwapOrder>>({
    queryKey: spotTwapHistoryKey(addr, runtime.info),
    queryFn: () => runtime.info.getTwapHistory(addr!),
    enabled: addr !== undefined,
    select: (rows) =>
      rows
        .map(spotTwapOrderFromHistoryEntry)
        .sort((left, right) => (right.createdTime ?? 0) - (left.createdTime ?? 0)),
    refetchInterval: 10_000,
  });
  return { data: query.data ?? [], isLoading: query.isLoading };
}

/** 现货 TWAP 子单成交（HTTP 快照 + WS 增量）。倒序（新在前）。 */
export function useSpotTwapSliceFills(addr: Address | undefined): {
  readonly data: ReadonlyArray<SpotTwapFill>;
  readonly isLoading: boolean;
} {
  const runtime = useSpotRuntime();
  const query = useQuery<ReadonlyArray<SpotTwapSliceFillDto>, Error, ReadonlyArray<SpotTwapFill>>({
    queryKey: spotTwapSliceFillsKey(addr, runtime.info),
    queryFn: () => runtime.info.getTwapSliceFills(addr!),
    enabled: addr !== undefined,
    select: (fills) =>
      fills.map(spotTwapFillFromDto).sort((left, right) => right.timestamp - left.timestamp),
    refetchInterval: 10_000,
  });
  return { data: query.data ?? [], isLoading: query.isLoading };
}

/**
 * 只订 History 一条（`userTwapHistory`）：TWAP 面板按子表门控时用——停在 History 才订，
 * 卸载 / addr 置空即退订。合并语义见 `mergeSpotTwapHistory`。
 */
export function useSpotTwapHistoryStream(addr: Address | undefined): void {
  const runtime = useSpotRuntime();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!addr) return;
    const { info, sub } = runtime;
    return sub.subscribeUserTwapHistory(addr, (entries, isSnapshot) => {
      queryClient.setQueryData<ReadonlyArray<SpotTwapHistoryEntry>>(
        spotTwapHistoryKey(addr, info),
        (prev) => mergeSpotTwapHistory(prev, entries, isSnapshot),
      );
    });
  }, [addr, queryClient, runtime]);
}

/**
 * 只订 Fill History 一条（`userTwapSliceFills`）：TWAP 面板按子表门控时用——停在 Fill History
 * 才订，卸载 / addr 置空即退订。合并语义见 `mergeSpotTwapFills`。
 */
export function useSpotTwapSliceFillsStream(addr: Address | undefined): void {
  const runtime = useSpotRuntime();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!addr) return;
    const { info, sub } = runtime;
    return sub.subscribeUserTwapSliceFills(addr, (fills, isSnapshot) => {
      queryClient.setQueryData<ReadonlyArray<SpotTwapSliceFillDto>>(
        spotTwapSliceFillsKey(addr, info),
        (prev) => mergeSpotTwapFills(prev, fills, isSnapshot),
      );
    });
  }, [addr, queryClient, runtime]);
}
