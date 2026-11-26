import { createContext, use, useEffect, useState, useSyncExternalStore } from "react";

import { CoreReconnect, type ReconnectSnapshot } from "./core-reconnect.ts";
import { desktopWorkbench } from "./desktop-workbench.ts";

// 桌面工作台和本机 core 的连通状态：断开时窗格保留最后一帧并调暗（不显示各自的断线提示），
// 恢复后窗格重新连上终端流。Web 没有本机 core，始终是「已连上」。

export interface CoreLink {
  lost: boolean;
  /** 从断开恢复过几次；变化时窗格重连。 */
  recoveries: number;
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

/** 桌面：读目录失败后按指数退避自动重读，成功后清零。返回横幅要显示的快照和「立即重连」。 */
export function useCoreReconnect(query: DirectoryQuery): {
  snapshot: ReconnectSnapshot;
  retryNow: () => void;
} {
  const [reconnect] = useState(() => new CoreReconnect());
  useEffect(() => () => reconnect.dispose(), [reconnect]);
  const { isError, isSuccess, isFetching, errorUpdatedAt, refetch } = query;
  useEffect(() => {
    if (!desktopWorkbench) return;
    if (isError && !isFetching) reconnect.failed(() => void refetch());
    else if (isSuccess && !isError) reconnect.succeeded();
  }, [reconnect, isError, isSuccess, isFetching, errorUpdatedAt, refetch]);
  const snapshot = useSyncExternalStore(reconnect.subscribe, reconnect.getSnapshot);
  return { snapshot, retryNow: () => reconnect.retryNow() };
}
