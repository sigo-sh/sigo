import { useEffect, useSyncExternalStore } from "react";

import type { CandleInterval } from "@sigla/shared-kernel";

import type { ChartReadoutController } from "./chartReadoutController";

/**
 * 读数行状态订阅 + 周期同步。周期是**外部系统（控制器缓存）**的状态，不是渲染派生值，
 * 故走 effect：切周期要连缓存一起清，否则新周期的第一根到达前会印上一周期的读数。
 */
export function useChartReadoutState(
  controller: ChartReadoutController,
  interval: CandleInterval | undefined,
) {
  useEffect(() => {
    controller.setInterval(interval);
  }, [controller, interval]);

  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}
