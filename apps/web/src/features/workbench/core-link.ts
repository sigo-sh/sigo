import { createContext, use, useEffect, useState, useSyncExternalStore } from "react";

import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { CoreReconnect, type ReconnectSnapshot } from "./core-reconnect.ts";
import { useWorkbench } from "./workbench-context.ts";

// 工作台和终端来源的连通状态：桌面读不到本机 core、Web 读不到远端电脑时，窗格保留最后一帧并调暗
// （不显示各自的断线提示），恢复后窗格重新连上终端流。桌面由横幅说明（DeskStateCoreLost），
// Web 由各窗格底部的失联条说明（DeskStatePanes）。

/** Web 读不到远端电脑：窗格失联条要用的电脑名、失联起点和「重试」。 */
export interface ComputerLoss {
  name: string;
  since: number;
  retrying: boolean;
  retry: () => void;
}

export interface CoreLink {
  lost: boolean;
  /** 从断开恢复过几次；变化时窗格重连。 */
  recoveries: number;
  /** 窗格渲染完成新帧时上报时间戳（仅写 ref，不触发重渲染），供失联横幅展示最后画面时间。 */
  reportFrame?: ((at: number) => void) | undefined;
  /** 远端电脑失联（只在 Web）；桌面的本机 core 断开不走这里。 */
  computer?: ComputerLoss | undefined;
}

export const CoreLinkContext = createContext<CoreLink>({ lost: false, recoveries: 0 });

export function useCoreLink(): CoreLink {
  return use(CoreLinkContext);
}

/** 工作台读本机 core 目录的查询状态（React Query 的子集）。 */
interface DirectoryQuery {
  isError: boolean;
  isSuccess: boolean;
  isFetching: boolean;
  errorUpdatedAt: number;
  refetch: () => unknown;
}

/** 桌面与本机浏览器：读目录失败后按指数退避自动重读，成功后清零。返回横幅要显示的快照和「立即重连」。 */
export function useCoreReconnect(query: DirectoryQuery): {
  snapshot: ReconnectSnapshot;
  retryNow: () => void;
} {
  const bridge = useDesktopBridge();
  const { local } = useWorkbench();
  const desktop = Boolean(bridge) || local;
  const [reconnect] = useState(() => new CoreReconnect());
  useEffect(() => () => reconnect.dispose(), [reconnect]);
  const { isError, isSuccess, isFetching, errorUpdatedAt, refetch } = query;
  useEffect(() => {
    if (!desktop) return;
    if (isError && !isFetching) reconnect.failed(() => void refetch());
    else if (isSuccess && !isError) reconnect.succeeded();
  }, [desktop, reconnect, isError, isSuccess, isFetching, errorUpdatedAt, refetch]);
  const snapshot = useSyncExternalStore(reconnect.subscribe, reconnect.getSnapshot);
  return { snapshot, retryNow: () => reconnect.retryNow() };
}

/**
 * Web：读远端电脑的目录失败、但之前读到过时算失联，记下失联起点；重新读到后计一次恢复，窗格据此重连。
 * `lost` 由调用方判断（只在远程环境、已有目录时成立）。
 */
export function useComputerLoss(
  lost: boolean,
  errorUpdatedAt: number,
): { lost: boolean; since: number; recoveries: number } {
  const [state, setState] = useState({ lost: false, since: 0, recoveries: 0 });
  if (lost !== state.lost) {
    const next = lost
      ? { lost, since: errorUpdatedAt, recoveries: state.recoveries }
      : { lost, since: 0, recoveries: state.recoveries + 1 };
    setState(next);
    return next;
  }
  return state;
}
