/**
 * useFundsLedgerWatch — funds 各资金流程共用的 HL 账本检测（外部系统：HL 账本 WS + info 补查；SIGLA-953）。
 *
 * 判据以 HTTP 补查为准，WS 推送只作加速：WS 会静默断开或丢增量（docs/spikes/hl-withdraw-shape/FINDINGS.md
 * §3、§5；SIGLA-953 testnet 实测充值因此永久卡在 slow），只在挂载时补查一次的 watch 遇到「入账晚于首查」
 * 就再也等不到。故：
 * - 挂载即订阅 WS 并立即补查；之后每轮按 `pollIntervalMs` 排下一轮（返回 `null` 即停止定时补查，
 *   只留 WS 与下列恢复信号）。
 * - 回到前台、恢复联网、WS 订阅打开失败 ⇒ 立即补查一次。前后台与联网读 React Query 的 `focusManager` /
 *   `onlineManager`（web 默认接 `visibilitychange` / `online`，mobile 壳已把 `AppState` 桥进去），
 *   后台期间不定时补查，省 HL info 配额。
 * - 同一时刻至多一个补查在途；补查失败只记一笔，照常排下一轮。
 */
import { useEffect, useEffectEvent } from "react";
import { focusManager, onlineManager } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import type { FundsLedgerEntry } from "../../domain/ledger/FundsLedgerEntry";
import type { FundsLedgerSource } from "../providers/fundsRuntime";

export interface FundsLedgerWatchOptions {
  readonly ledger: FundsLedgerSource;
  /** master 地址；缺省即不挂。 */
  readonly user: Address | null | undefined;
  /** 补查起点（HL 账本 `startTime`，已含时钟容差）；`null` 即不挂。 */
  readonly startTime: number | null;
  /** 距下一轮补查的间隔；`null` = 不再定时补查。 */
  readonly pollIntervalMs: (nowMs: number) => number | null;
  /** WS 推送到的条目。 */
  readonly onPush: (entries: readonly FundsLedgerEntry[]) => void;
  /** 补查（完整读取）到的条目；`readStartedAt` 为该次请求发起时刻。 */
  readonly onRead: (entries: readonly FundsLedgerEntry[], readStartedAt: number) => void;
  /** 诊断日志里的流程名。 */
  readonly label: string;
}

export function useFundsLedgerWatch({
  ledger,
  user,
  startTime,
  pollIntervalMs,
  onPush,
  onRead,
  label,
}: FundsLedgerWatchOptions): void {
  const nextPollMs = useEffectEvent(pollIntervalMs);
  const handlePush = useEffectEvent(onPush);
  const handleRead = useEffectEvent(onRead);

  useEffect(() => {
    if (!user || startTime === null) return;
    let disposed = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      clearTimeout(timer);
      timer = undefined;
      if (disposed || !focusManager.isFocused()) return;
      const delay = nextPollMs(Date.now());
      if (delay !== null) timer = setTimeout(read, delay);
    };
    const read = () => {
      if (disposed || inFlight) return;
      inFlight = true;
      clearTimeout(timer);
      const readStartedAt = Date.now();
      ledger
        .read(user, startTime)
        .then((entries) => {
          if (!disposed) handleRead(entries, readStartedAt);
        })
        .catch((error: unknown) => {
          console.warn(`[funds] ${label} ledger read failed:`, error);
        })
        .finally(() => {
          inFlight = false;
          schedule();
        });
    };

    const unsubscribe = ledger.subscribe(
      user,
      (entries) => handlePush(entries),
      (error) => {
        console.warn(`[funds] ${label} ledger subscription failed:`, error);
        read();
      },
    );
    const unsubscribeFocus = focusManager.subscribe((focused) => {
      if (focused) read();
      else clearTimeout(timer);
    });
    const unsubscribeOnline = onlineManager.subscribe((online) => {
      if (online) read();
    });
    read();

    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      unsubscribeFocus();
      unsubscribeOnline();
    };
  }, [ledger, user, startTime, label]);
}
