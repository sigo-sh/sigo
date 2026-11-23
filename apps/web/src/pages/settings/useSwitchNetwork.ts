/**
 * Network 切换 hook。
 *
 * 直接操作 `networkConfig`（shared-kernel 单例，非经 React context）：
 * - 切换前后属同一 NetworkConfig 单例，listener 会触发；细粒度 cache 失效不接，
 *   用最稳的 `qc.clear()` + `window.location.reload()` 兜底。
 * - 路径：networkConfig.switchNetwork(net) → qc.clear() → reload
 */
import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { Network } from "@sigla/shared-kernel";

import { platformRuntime } from "@/boot/platformRuntime";

export function useSwitchNetwork() {
  const qc = useQueryClient();

  const current = platformRuntime.network.getCurrentNetwork();

  const switchTo = useCallback(
    (net: Network) => {
      if (net === platformRuntime.network.getCurrentNetwork()) return;
      platformRuntime.network.switchNetwork(net);
      qc.clear();
      // reload 保证以旧 endpoint 绑定的 client / WS provider 全部重建
      window.location.reload();
    },
    [qc],
  );

  return { current, switchTo } as const;
}
