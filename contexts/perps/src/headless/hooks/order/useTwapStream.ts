/**
 * TWAP History/Fill 的惰性 WS→RQ 桥（按子表门控订阅）。
 *
 * Active（twapStates）走账户 feed（`useTwapStates`）；History/Fill 是回看数据，故惰性——TWAP 面板停在
 * History 才订 `userTwapHistory`、停在 Fill History 才订 `userTwapSliceFills`，写对应 RQ cache
 * （DTO 形状，读 hook 的 select 再归一化）。底层 channel 经 transport refcount 与他处共享。
 *
 * 合并语义：snapshot 替换；增量追加去重。Fill 复用 mergeFills（按 tid）；History 按
 * `twapId-status-time` 去重（一次状态事件 = 一行）。HTTP refetch 兜底（见 useTwapRead）。
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import { mergeFills } from "../../../domain/calculators/accountLedgerMerge";
import type { TwapHistoryEntry, UserFill } from "../../../domain/entities/AccountDto";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { twapHistoryKey, twapSliceFillsKey } from "./useTwapRead";

/** History cache 上限（防长会话无界增长）。 */
const MAX_HISTORY = 2_000;

function historyKey(e: TwapHistoryEntry): string {
  return `${String(e.twapId ?? "?")}-${e.status}-${String(e.time)}`;
}

/** 快照替换；增量则新条目在前、按 key 去重、上限截断。导出供单测。 */
export function mergeTwapHistory(
  prev: ReadonlyArray<TwapHistoryEntry> | undefined,
  incoming: ReadonlyArray<TwapHistoryEntry>,
  isSnapshot: boolean,
): ReadonlyArray<TwapHistoryEntry> {
  if (isSnapshot || !prev) return incoming.slice(0, MAX_HISTORY);
  const seen = new Set<string>();
  const merged: TwapHistoryEntry[] = [];
  for (const e of [...incoming, ...prev]) {
    const k = historyKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(e);
    if (merged.length >= MAX_HISTORY) break;
  }
  return merged;
}

/**
 * 只订 History 一条（`userTwapHistory`）：TWAP 面板按子表门控时用——停在 History 才订，
 * 卸载 / addr 置空即退订。合并语义见文件头。
 */
export function useTwapHistoryStream(addr: Address | undefined): void {
  const { info, sub } = usePerpsRuntime();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!addr) return;
    return sub.subscribeUserTwapHistory(addr, (history, isSnapshot) => {
      queryClient.setQueryData<ReadonlyArray<TwapHistoryEntry>>(
        twapHistoryKey(addr, info),
        (prev) => mergeTwapHistory(prev, history, isSnapshot),
      );
    });
  }, [addr, info, queryClient, sub]);
}

/**
 * 只订 Fill History 一条（`userTwapSliceFills`）：TWAP 面板按子表门控时用——停在 Fill History
 * 才订，卸载 / addr 置空即退订。合并语义见文件头。
 */
export function useTwapSliceFillsStream(addr: Address | undefined): void {
  const { info, sub } = usePerpsRuntime();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!addr) return;
    return sub.subscribeUserTwapSliceFills(addr, (fills, isSnapshot) => {
      queryClient.setQueryData<ReadonlyArray<UserFill>>(twapSliceFillsKey(addr, info), (prev) =>
        mergeFills(prev, fills, isSnapshot),
      );
    });
  }, [addr, info, queryClient, sub]);
}
