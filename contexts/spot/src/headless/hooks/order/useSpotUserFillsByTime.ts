import { useEffect, useState } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import { projectSpotUserFillsByTime } from "../../../infrastructure/SpotInfoRepository";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

/** 窗口读查询与当前市场 WS 失效信号；始终展示服务端聚合态。 */
export function useSpotUserFillsByTime(
  address: Address | undefined,
  coin: string | undefined,
  enabled: boolean,
) {
  const runtime = useSpotRuntime();
  const queryClient = useQueryClient();
  const [version, setVersion] = useState(0);
  const prefix = ["spot", "userFillsByTime", address, coin, runtime.network] as const;
  useEffect(() => {
    if (!address || !coin || !enabled) return;
    const queryKey = ["spot", "userFillsByTime", address, coin, runtime.network] as const;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const unsubscribe = runtime.sub.subscribeAccountUserFills(address, (fills, isSnapshot) => {
      if (!isSnapshot && !fills.some((fill) => fill.coin === coin)) return;
      clearTimeout(timer);
      // 先取消旧窗口，避免 WS 已到而旧 REST 仍回写缓存；短成功缓存由 transport 豁免。
      void queryClient.cancelQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
      timer = setTimeout(() => {
        if (active) setVersion((value) => value + 1);
      }, 300);
    });
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
      void queryClient.cancelQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
    };
  }, [address, coin, enabled, queryClient, runtime]);

  return {
    version: `${runtime.network}:${version}`,
    project: projectSpotUserFillsByTime,
    query: (from: number, to: number) =>
      // eslint-disable-next-line @tanstack/query/exhaustive-deps -- address/coin在prefix内，runtime.info由network唯一决定（ADR-0169）。
      queryOptions({
        // runtime 与 network 同寿；key 仅用原语（ADR-0169）。
        queryKey: [...prefix, from, to],
        queryFn: ({ signal }) => {
          if (!address || !coin) throw new Error("useSpotUserFillsByTime: no account or market");
          return runtime.info.getUserFillsByTime(address, coin, from * 1000, to * 1000, signal);
        },
        staleTime: Infinity,
        retry: false,
      }),
  };
}
