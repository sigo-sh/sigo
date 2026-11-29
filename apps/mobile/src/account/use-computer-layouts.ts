import type { LayoutView } from "@sigo/layout/client";
import { useQueries } from "@tanstack/react-query";

import { listLayout } from "../environment-api.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";
import { layoutFailureState, type LayoutCore } from "./space-views.ts";

/** 布局轮询间隔：手机没有文档推送，按上游交接用 5 秒补读；断线恢复后同一轮询会拿到最新布局。 */
const LAYOUT_REFRESH_MS = 5_000;

export interface ComputerLayouts {
  /** 按传入 core 的顺序给出布局；还没读到时是 undefined。 */
  views: (LayoutView | undefined)[];
  /** 本机 core 的布局读取失败：界面据此显示全局「正在重连」。机器失败由机器自己的状态行说明。 */
  failed: boolean;
  /** 读取失败的 core；机器目标只看这一项，不升级成整台电脑的失败条。 */
  failedCoreIds: ReadonlySet<string>;
  /** 至少一个 core 的布局还没读到。 */
  loading: boolean;
  retry: () => void;
}

/**
 * 一台电脑上各 core 的共享布局（SIGO-201）。同一份查询缓存按电脑和 core 区分；
 * 隔几秒重读，外部客户端写入和断线恢复后的新文档都会自动出现。
 * `enabled` 在 Spaces 不可见或 App 在后台时为 false，不继续打中继。
 */
export function useComputerLayouts(
  connection: EnvironmentConnection,
  cores: readonly LayoutCore[],
  enabled: boolean,
): ComputerLayouts {
  const queries = useQueries({
    queries: cores.map(({ coreId }) => ({
      queryKey: ["computer-layout", connection.id, coreId],
      queryFn: ({ signal }: { signal: AbortSignal }) => listLayout(connection, coreId, signal),
      enabled,
      refetchInterval: enabled ? LAYOUT_REFRESH_MS : false,
      retry: false,
    })),
  });
  const failedCoreIds = new Set(
    cores.flatMap(({ coreId }, index) => (queries[index]?.isError ? [coreId] : [])),
  );
  return {
    views: queries.map(({ data }) => data),
    ...layoutFailureState(cores, failedCoreIds),
    loading: queries.some(({ isPending }) => isPending),
    retry: () => {
      for (const query of queries) void query.refetch();
    },
  };
}
