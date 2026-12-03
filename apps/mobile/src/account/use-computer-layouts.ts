import type { LayoutView } from "@sigo/layout/client";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef } from "react";

import { listLayout } from "../environment-api.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";
import { layoutFailureState, type LayoutCore } from "./space-views.ts";

/** 布局轮询间隔：手机没有文档推送，按上游交接用 5 秒补读；断线恢复后也会由投影流恢复信号立刻补读。 */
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

function isCoreQueryable(core: LayoutCore): boolean {
  if (!core.machine || typeof core.machine !== "object") return true;
  const state = "state" in core.machine ? core.machine.state : undefined;
  return state === undefined || state === "connected";
}

/**
 * 一台电脑上各 core 的共享布局（SIGO-201 / SIGO-263）。同一份查询缓存按电脑和 core 区分；
 * - `enabled` 在 Spaces 不可见、App 在后台、或环境/本机 core 已知失联时为 false，不继续打中继；
 * - 离线/身份失配的机器目标暂停布局请求、保留旧布局，待机器目标恢复在线后自动续读；
 * - `recoveryToken` 在环境投影流断线/core 失联恢复时递增，立刻补读最新布局而不必干等下一轮间隔。
 */
export function useComputerLayouts(
  connection: EnvironmentConnection,
  cores: readonly LayoutCore[],
  enabled: boolean,
  recoveryToken = 0,
): ComputerLayouts {
  const queries = useQueries({
    queries: cores.map((core) => {
      const coreEnabled = enabled && isCoreQueryable(core);
      return {
        queryKey: ["computer-layout", connection.id, core.coreId],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          listLayout(connection, core.coreId, signal),
        enabled: coreEnabled,
        refetchInterval: coreEnabled ? LAYOUT_REFRESH_MS : false,
        retry: false,
      };
    }),
  });

  const lastRecovery = useRef(recoveryToken);
  const refetchAll = useEffectEvent(() => {
    for (const [index, query] of queries.entries()) {
      const core = cores[index];
      if (core && isCoreQueryable(core)) {
        void query.refetch();
      }
    }
  });
  useEffect(() => {
    if (!enabled || recoveryToken === lastRecovery.current) return;
    lastRecovery.current = recoveryToken;
    refetchAll();
  }, [enabled, recoveryToken]);

  const failedCoreIds = new Set(
    cores.flatMap(({ coreId }, index) => (queries[index]?.isError ? [coreId] : [])),
  );
  return {
    views: queries.map(({ data }) => data),
    ...layoutFailureState(cores, failedCoreIds),
    loading: queries.some((query, index) => {
      const core = cores[index];
      return Boolean(core && isCoreQueryable(core) && query.isPending);
    }),
    retry: () => {
      refetchAll();
    },
  };
}
