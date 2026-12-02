import type { LocalCoreStatus } from "@sigo/environment/contract";
import { createContext, use, useEffect, useState } from "react";

// 工作台和终端来源的连通状态：按客户端到环境传输、本机/远端 core、机器目标、单窗格四层范围区分（SIGO-262）。
// 本机 core 重连退避由 Companion 的 LocalCoreManager 统一维护并经 `/api/environment/stream` 推送，
// 客户端不再维护独立的 core 退避计时器（原 core-reconnect.ts 过渡物已清理）。

export interface ReconnectSnapshot {
  /** core 失联，正在由 Companion 自动重连。 */
  lost: boolean;
  /** 本次断开以来已自动或手动重试的次数。 */
  retries: number;
  /** 离下一次重试还有几秒（向上取整）；正在重连或未排程时为 undefined。 */
  secondsLeft: number | undefined;
  /** 从断开恢复过几次：窗格据此重新连上终端流。 */
  recoveries: number;
}

/** 远端电脑环境传输中断或宿主 core 失联：窗格失联条要用的电脑名、范围、失联起点和「重试」。 */
export interface ComputerLoss {
  name: string;
  since: number;
  retrying: boolean;
  retry: () => void;
  scope?: "client_transport" | "local_core" | undefined;
  state?: string | undefined;
  message?: string | undefined;
}

export interface CoreLink {
  lost: boolean;
  /** 从断开恢复过几次；变化时窗格重连。 */
  recoveries: number;
  /** 桌面本机 Companion 重启恢复次数：用于唤醒桌面原生直连窗格重新对齐控制流而不卸载画面。 */
  companionRestarts?: number | undefined;
  /** 桌面本机终端 Host 子进程状态（仅影响本机依赖 Host 的窗格，不牵连目录和远端电脑）。 */
  hostStatus?: "ready" | "restarting" | "unavailable" | undefined;
  /** 窗格渲染完成新帧时上报时间戳（仅写 ref，不触发重渲染），供失联横幅展示最后画面时间。 */
  reportFrame?: ((at: number) => void) | undefined;
  /** 单窗格终端流断开时的非破坏性环境流探测（健康时不掐断环境流）。 */
  probeEnvironment?: (() => void) | undefined;
  /** 远端电脑失联（只在 Web）；桌面的本机 core 断开不走这里。 */
  computer?: ComputerLoss | undefined;
}

export const CoreLinkContext = createContext<CoreLink>({ lost: false, recoveries: 0 });

export function useCoreLink(): CoreLink {
  return use(CoreLinkContext);
}

/**
 * 展示 Companion 推送的 core 自动重连状态与倒计时（不再在客户端本地跑 core 重连定时器）：
 * - 已连上 `/api/environment/stream` 时直接读 `coreStatus.attempt` / `coreStatus.nextRetryAt`；
 * - 启动时 Companion 回 `503 core_unavailable` 则读流重连的 `fallbackAttempt` / `fallbackNextRetryAt`；
 * - 失联恢复时递增 `recoveries` 驱动受影响窗格自动重附着。
 */
export function useCoreReconnect({
  lost,
  coreStatus,
  fallbackAttempt = 0,
  fallbackNextRetryAt = null,
  onRetry,
}: {
  lost: boolean;
  coreStatus: LocalCoreStatus | undefined;
  fallbackAttempt?: number | undefined;
  fallbackNextRetryAt?: number | null | undefined;
  onRetry: () => unknown;
}): {
  snapshot: ReconnectSnapshot;
  retryNow: () => void;
} {
  const [track, setTrack] = useState<{ wasLost: boolean; recoveries: number }>({
    wasLost: false,
    recoveries: 0,
  });
  const [now, setNow] = useState(() => Date.now());

  if (lost !== track.wasLost) {
    setTrack({
      wasLost: lost,
      recoveries: !lost ? track.recoveries + 1 : track.recoveries,
    });
  }

  useEffect(() => {
    if (!lost) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [lost]);

  const nextRetryAt = coreStatus?.nextRetryAt ?? fallbackNextRetryAt;
  const secondsLeft =
    lost && nextRetryAt !== null ? Math.max(0, Math.ceil((nextRetryAt - now) / 1000)) : undefined;
  const retries = coreStatus?.attempt ?? fallbackAttempt;

  return {
    snapshot: {
      lost,
      retries: lost ? retries : 0,
      secondsLeft,
      recoveries: track.recoveries,
    },
    retryNow: () => void onRetry(),
  };
}

/**
 * Web：远端电脑传输或宿主 core 失联、但之前读到过目录时记下失联起点；恢复后计一次恢复，窗格据此重连。
 */
export function useComputerLoss(
  lost: boolean,
  disconnectedAt: number,
): { lost: boolean; since: number; recoveries: number } {
  const [state, setState] = useState({ lost: false, since: 0, recoveries: 0 });
  if (lost !== state.lost) {
    const next = lost
      ? { lost, since: disconnectedAt, recoveries: state.recoveries }
      : { lost, since: 0, recoveries: state.recoveries + 1 };
    setState(next);
    return next;
  }
  return state;
}
