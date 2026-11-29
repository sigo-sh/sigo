import type { LayoutView } from "@sigo/layout/client";
import { useQueries } from "@tanstack/react-query";

import { listLayout } from "../environment-api.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";

/** 布局轮询间隔：手机没有文档推送，按上游交接用 5 秒补读；断线恢复后同一轮询会拿到最新布局。 */
const LAYOUT_REFRESH_MS = 5_000;

export interface ComputerLayouts {
  /** 按传入 core 的顺序给出布局；还没读到时是 undefined。 */
  views: (LayoutView | undefined)[];
  /** 任一 core 的布局读取失败：界面据此显示「正在重连」，不把空列表说成「没有 Space」。 */
  failed: boolean;
  /** 至少一个 core 的布局还没读到。 */
  loading: boolean;
  retry: () => void;
}

/**
 * 一台电脑上各 core 的共享布局（SIGO-201）。同一份查询缓存按电脑和 core 区分；
 * 隔几秒重读，外部客户端写入和断线恢复后的新文档都会自动出现。
 */
export function useComputerLayouts(
  connection: EnvironmentConnection,
  coreIds: readonly string[],
): ComputerLayouts {
  const queries = useQueries({
    queries: coreIds.map((coreId) => ({
      queryKey: ["computer-layout", connection.id, coreId],
      queryFn: ({ signal }: { signal: AbortSignal }) => listLayout(connection, coreId, signal),
      refetchInterval: LAYOUT_REFRESH_MS,
      retry: false,
    })),
  });
  return {
    views: queries.map(({ data }) => data),
    failed: queries.some(({ isError }) => isError),
    loading: queries.some(({ isPending }) => isPending),
    retry: () => {
      for (const query of queries) void query.refetch();
    },
  };
}
